import { Button, Switch } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { getAboutOptions, getSettingsOptions } from "../../client/@tanstack/react-query.gen";
import type { SettingsRead } from "../../client/types.gen";
import { PageHeader } from "../../components/PageHeader";
import { QueryError } from "../../components/QueryError";
import { Scroll } from "../../components/Scroll";
import { SegmentSwitch } from "../../components/SegmentSwitch";
import { TimeZoneField } from "../../components/TimeZoneField";
import { useChangeToast } from "../../stores/changeToastStore";
import { PANEL_DEFAULT_WIDTH, useDetailPanel } from "../../stores/detailPanelStore";
import { MODULES, useModules } from "../../stores/modulesStore";
import { SIDEBAR_DEFAULT_WIDTH, useSidebarStore } from "../../stores/sidebarStore";
import { AccountSection } from "./AccountSection";
import { CalendarSyncSection } from "./CalendarSyncSection";
import { SECONDARY_BUTTON, SelectMenu, SettingRow, useUpdateSettings } from "./controls";
import { ImportExportSection } from "./ImportExportSection";
import { RemindersSection } from "./RemindersSection";
import {
  DAY_ENDS_AT,
  hourLabel,
  type LayoutState,
  layoutChanges,
  OPEN_ON_START,
  type SectionId,
  THEMES,
  TIME_FORMATS,
} from "./settings";
import { TagsSection } from "./TagsSection";

const DEFAULT_LAYOUT: LayoutState = {
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  sidebarHidden: false,
  panelWidth: PANEL_DEFAULT_WIDTH,
};

/** Settings (approved-settings.html):
 * the sections in the sidebar, then a 720 px column of section cards. */
export function SettingsPage() {
  const settings = useQuery(getSettingsOptions());
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader title="Settings" />
      <Scroll direction="both" className="min-h-0 flex-1 px-(--page-gutter) pt-4 pb-[120px]">
        {settings.isError ? (
          <QueryError error={settings.error} onRetry={settings.refetch} />
        ) : settings.data ? (
          <div className="mx-auto flex w-full max-w-[640px] flex-col divide-y divide-(--border-default)/60">
            <Section id="general" title="General">
              <GeneralRows settings={settings.data} />
            </Section>
            <Section id="reminders" title="Reminders">
              <RemindersSection />
            </Section>
            <Section id="modules" title="Modules">
              <ModuleRows />
            </Section>
            <Section id="tags" title="Tags">
              <TagsSection />
            </Section>
            <Section id="data" title="Data">
              <ImportExportSection />
            </Section>
            <Section id="calendar" title="Calendar sync">
              <CalendarSyncSection />
            </Section>
            <Section id="account" title="Account">
              <AccountSection />
            </Section>
            <Section id="about" title="About">
              <AboutRows />
            </Section>
          </div>
        ) : null}
      </Scroll>
    </main>
  );
}

function Section({ id, title, children }: { id: SectionId; title: string; children: ReactNode }) {
  return (
    <section
      id={`settings-${id}`}
      aria-labelledby={`settings-${id}-title`}
      className="py-5 first:pt-0"
    >
      <h2 id={`settings-${id}-title`} className="mb-1 type-card-title text-(--text-primary)">
        {title}
      </h2>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

function GeneralRows({ settings }: { settings: SettingsRead }) {
  const { save } = useUpdateSettings();
  const format = settings.time_format;
  return (
    <>
      <SettingRow label="Theme">
        <SegmentSwitch
          label="Theme"
          value={settings.theme}
          options={THEMES}
          onChange={(theme) => save({ theme })}
        />
      </SettingRow>
      <SettingRow label="Time zone" data="Today, reminders and the calendar follow it.">
        <TimeZoneField
          value={settings.timezone}
          className="w-56"
          onChange={(timezone) => save({ timezone })}
        />
      </SettingRow>
      <SettingRow label="Open on start">
        <SegmentSwitch
          label="Open on start"
          value={settings.open_on_start}
          options={OPEN_ON_START}
          onChange={(open_on_start) => save({ open_on_start })}
        />
      </SettingRow>
      <SettingRow label="Time format">
        <SegmentSwitch
          label="Time format"
          value={format}
          options={TIME_FORMATS}
          onChange={(time_format) => save({ time_format })}
        />
      </SettingRow>
      <SettingRow label="Day ends at">
        <SelectMenu
          label="Day ends at"
          value={settings.day_ends_at}
          options={DAY_ENDS_AT}
          format={(hour) => hourLabel(hour, format)}
          onChange={(day_ends_at) => save({ day_ends_at })}
        />
      </SettingRow>
      <ResetLayoutRow />
    </>
  );
}

/** Puts the sidebar and the detail panel back to their default sizes, with Undo. */
/** The optional modules, each on or off. Off hides it everywhere; its data is kept. */
function ModuleRows() {
  const enabled = useModules((state) => state.enabled);
  const setEnabled = useModules((state) => state.setEnabled);
  const { save } = useUpdateSettings();
  return (
    <>
      {MODULES.map((module) => (
        <SettingRow key={module.key} label={module.label} data={module.description}>
          <Switch
            size="sm"
            aria-label={module.label}
            isSelected={enabled[module.key]}
            onChange={(on) => {
              setEnabled(module.key, on);
              save({ enabled_modules: { ...enabled, [module.key]: on } });
            }}
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </SettingRow>
      ))}
    </>
  );
}

function ResetLayoutRow() {
  const sidebar = useSidebarStore();
  const panelWidth = useDetailPanel((state) => state.width);
  const setPanelWidth = useDetailPanel((state) => state.setWidth);
  const showLocal = useChangeToast((state) => state.showLocal);
  const layout: LayoutState = {
    sidebarWidth: sidebar.width,
    sidebarHidden: sidebar.collapsed,
    panelWidth,
  };
  const changes = layoutChanges(layout, DEFAULT_LAYOUT);

  const apply = (to: LayoutState) => {
    const store = useSidebarStore.getState();
    store.setWidth(to.sidebarWidth);
    store.setCollapsed(to.sidebarHidden);
    setPanelWidth(to.panelWidth);
  };
  const reset = () => {
    const before = layout;
    apply(DEFAULT_LAYOUT);
    showLocal("Layout reset", () => apply(before));
  };

  return (
    <SettingRow label="Reset layout" data={changes || null}>
      <Button className={SECONDARY_BUTTON} isDisabled={!changes} onPress={reset}>
        Reset
      </Button>
    </SettingRow>
  );
}

function AboutRows() {
  const about = useQuery(getAboutOptions());
  return (
    <>
      <SettingRow label="Version">
        <span className="type-body text-(--text-secondary) tabular-nums">
          {about.data?.version}
        </span>
      </SettingRow>
      <SettingRow label="Database" data={about.data?.database}>
        {null}
      </SettingRow>
    </>
  );
}
