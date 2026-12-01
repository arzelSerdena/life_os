import { Button, Switch } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  createCalendarSubscriptionMutation,
  deleteCalendarSubscriptionMutation,
  getCalendarFeedOptions,
  getCalendarFeedQueryKey,
  listCalendarSubscriptionsOptions,
  listLifeAreasOptions,
  refreshCalendarSubscriptionMutation,
  regenerateCalendarFeedMutation,
  turnOffCalendarFeedMutation,
  updateCalendarFeedMutation,
  updateCalendarSubscriptionMutation,
} from "../../client/@tanstack/react-query.gen";
import { exportEventsIcs, importIcs } from "../../client/sdk.gen";
import type {
  CalendarFeedRead,
  CalendarFeedUpdate,
  ExternalCalendarRead,
} from "../../client/types.gen";
import { errorMessage } from "../../errors";
import { useChangeToast } from "../../stores/changeToastStore";
import { useRefreshExternal } from "../calendar/subscriptions";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { AREA_PALETTES, areaDataAttribute } from "../life-areas/palette";
import { SECONDARY_BUTTON, SelectMenu, SettingRow } from "./controls";
import { FileButton, useDownload } from "./ImportExportSection";
import { feedUrl, icsImportMessage, updatedLabel } from "./settings";

const FIELD =
  "h-7 min-w-0 rounded-(--radius-6) border border-(--border-default) bg-(--bg-surface) px-2 type-body text-(--text-primary) outline-none focus:border-(--color-brand-600) placeholder:text-(--text-tertiary)";
const PALETTE_KEYS: string[] = AREA_PALETTES.map((palette) => palette.key);
const PALETTE_NAMES = new Map<string, string>(
  AREA_PALETTES.map((palette) => [palette.key, palette.name]),
);

type Flag = keyof CalendarFeedUpdate;

const FLAGS: { key: Flag; label: string }[] = [
  { key: "include_events", label: "Show events" },
  { key: "include_timed_tasks", label: "Show tasks with a time" },
  { key: "include_all_day_tasks", label: "Show tasks without a time" },
  { key: "include_blocks", label: "Show blocks" },
];

/** Settings › Calendar sync: the secret feed link calendar apps subscribe to, what it
 * holds, and the one-time `.ics` import and export. */
export function CalendarSyncSection() {
  const feed = useQuery(getCalendarFeedOptions()).data;
  return (
    <>
      <FeedRow feed={feed} />
      {feed?.enabled && feed.path ? (
        <>
          <LinkRow path={feed.path} />
          {FLAGS.map((flag) => (
            <FlagRow key={flag.key} feed={feed} flag={flag.key} label={flag.label} />
          ))}
          <p className="pt-1 pb-2.5 type-meta text-(--text-tertiary)">
            Google Calendar checks subscribed calendars every 12 to 24 hours, so changes can take
            that long to show there. Apple Calendar and Outlook check more often.
          </p>
        </>
      ) : null}
      <ImportIcsRow />
      <ExportIcsRow />
      <SubscriptionsGroup />
    </>
  );
}

/** Other calendars shown read-only on the Calendar and Home, fetched by the server. */
function SubscriptionsGroup() {
  const calendars = useQuery(listCalendarSubscriptionsOptions()).data ?? [];
  return (
    <section aria-label="Subscribed calendars" className="border-t border-(--border-default)/50">
      <div className="flex flex-col gap-0.5 pt-2.5">
        <span className="type-body font-medium text-(--text-primary)">Subscribed calendars</span>
        <span className="type-meta text-(--text-tertiary)">
          Show another calendar's events here, read-only, by its https:// or webcal:// address. They
          refresh every 15 to 30 minutes.
        </span>
      </div>
      {calendars.length > 0 && (
        <ul aria-label="Your subscribed calendars" className="flex flex-col">
          {calendars.map((calendar) => (
            <SubscriptionRow key={calendar.id} calendar={calendar} />
          ))}
        </ul>
      )}
      <NewSubscriptionForm />
    </section>
  );
}

function NewSubscriptionForm() {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const refreshExternal = useRefreshExternal();
  const show = useChangeToast((state) => state.show);
  const create = useMutation({
    ...createCalendarSubscriptionMutation(),
    onSuccess: async (made) => {
      setName("");
      setUrl("");
      show(
        made.last_error
          ? `Subscribed to “${made.name}”, but it couldn't be fetched yet`
          : `Subscribed to “${made.name}” · ${made.event_count} events`,
        null,
      );
      await refreshExternal();
    },
  });
  const ready = name.trim() !== "" && url.trim() !== "";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready && !create.isPending) create.mutate({ body: { name: name.trim(), url: url.trim() } });
  };
  return (
    <form
      onSubmit={submit}
      aria-label="Subscribe to a calendar"
      className="flex flex-wrap items-center gap-2 py-2.5"
    >
      <input
        aria-label="Calendar name"
        placeholder="Name, such as Work"
        value={name}
        maxLength={100}
        onChange={(event) => setName(event.target.value)}
        className={`${FIELD} w-40`}
      />
      <input
        aria-label="Calendar address"
        placeholder="https://… or webcal://… address"
        value={url}
        maxLength={2000}
        inputMode="url"
        onChange={(event) => setUrl(event.target.value)}
        className={`${FIELD} min-w-48 flex-1`}
      />
      <Button
        type="submit"
        className={SECONDARY_BUTTON}
        isDisabled={!ready}
        isPending={create.isPending}
      >
        <Plus aria-hidden />
        Subscribe
      </Button>
      {create.isError && (
        <span role="alert" className="basis-full type-meta text-(--text-danger)">
          {errorMessage(create.error) || "Couldn't subscribe to it."}
        </span>
      )}
    </form>
  );
}

function SubscriptionRow({ calendar }: { calendar: ExternalCalendarRead }) {
  const refreshExternal = useRefreshExternal();
  const fail = useChangeToast((state) => state.fail);
  const [removing, setRemoving] = useState(false);
  const path = { subscription_id: calendar.id };
  const update = useMutation({
    ...updateCalendarSubscriptionMutation(),
    onSuccess: () => refreshExternal(),
    onError: (error) => fail("Couldn't save that.", error),
  });
  const refresh = useMutation({
    ...refreshCalendarSubscriptionMutation(),
    onSuccess: () => refreshExternal(),
    onError: (error) => fail("Couldn't refresh it.", error),
  });
  const remove = useMutation(deleteCalendarSubscriptionMutation());
  const status = calendar.last_error
    ? calendar.last_error
    : `${calendar.event_count} events · ${updatedLabel(calendar.last_fetched_at, new Date())}`;
  return (
    <li
      aria-label={calendar.name}
      data-area={areaDataAttribute(calendar.color)}
      className="flex min-h-[52px] min-w-0 flex-wrap items-center gap-3 border-t border-(--border-default)/50 py-2.5"
    >
      <span aria-hidden className="size-2.5 shrink-0 rounded-[3px] bg-(--area-solid)" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate type-body font-medium text-(--text-primary)">
          {calendar.name}
        </span>
        <span className="truncate type-meta text-(--text-tertiary)" title={calendar.url}>
          {calendar.url}
        </span>
        <span
          className={`flex min-w-0 items-center gap-1 type-meta ${calendar.last_error ? "text-(--text-danger)" : "text-(--text-tertiary)"}`}
        >
          {calendar.last_error && (
            <CircleAlert role="img" aria-label="Couldn't refresh" className="size-3 shrink-0" />
          )}
          <span className="truncate">{status}</span>
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <SelectMenu
          label={`${calendar.name} colour`}
          value={calendar.color}
          options={PALETTE_KEYS}
          format={(key) => PALETTE_NAMES.get(key) ?? key}
          onChange={(color) => update.mutate({ path, body: { color } })}
        />
        <FeedSwitch
          label={`Show ${calendar.name}`}
          isSelected={calendar.visible}
          isDisabled={update.isPending}
          onChange={(visible) => update.mutate({ path, body: { visible } })}
        />
        <Button
          className={SECONDARY_BUTTON}
          isPending={refresh.isPending}
          onPress={() => refresh.mutate({ path })}
        >
          Refresh
        </Button>
        <Button className={SECONDARY_BUTTON} onPress={() => setRemoving(true)}>
          Remove…
        </Button>
      </div>
      {removing && (
        <ConfirmDialog
          title={`Unsubscribe from “${calendar.name}”?`}
          action="Unsubscribe"
          tone="plain"
          groups={[]}
          choice={
            <p className="type-body text-(--text-secondary)">
              Its events disappear from your Calendar and Home. The calendar itself isn't changed.
            </p>
          }
          onConfirm={async () => {
            await remove.mutateAsync({ path });
            setRemoving(false);
            await refreshExternal();
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </li>
  );
}

/** Puts the feed the API answered with in the cache, so the rows show it at once. */
function useSaveFeed() {
  const queryClient = useQueryClient();
  return (feed: CalendarFeedRead) => {
    queryClient.setQueryData(getCalendarFeedQueryKey(), feed);
  };
}

function FeedSwitch({
  label,
  isSelected,
  isDisabled,
  onChange,
}: {
  label: string;
  isSelected: boolean;
  isDisabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <Switch
      size="sm"
      aria-label={label}
      isSelected={isSelected}
      isDisabled={isDisabled}
      onChange={onChange}
    >
      <Switch.Content>
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
      </Switch.Content>
    </Switch>
  );
}

function FeedRow({ feed }: { feed: CalendarFeedRead | undefined }) {
  const save = useSaveFeed();
  const queryClient = useQueryClient();
  const fail = useChangeToast((state) => state.fail);
  const turnOn = useMutation({
    ...regenerateCalendarFeedMutation(),
    onSuccess: (data) => save(data),
    onError: (error) => fail("Couldn't turn the feed on.", error),
  });
  const turnOff = useMutation({
    ...turnOffCalendarFeedMutation(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: getCalendarFeedQueryKey() }),
    onError: (error) => fail("Couldn't turn the feed off.", error),
  });
  return (
    <SettingRow
      label="Calendar feed"
      data="A private link Google, Apple or Outlook Calendar subscribes to"
    >
      <FeedSwitch
        label="Calendar feed"
        isSelected={feed?.enabled ?? false}
        isDisabled={!feed || turnOn.isPending || turnOff.isPending}
        onChange={(on) => (on ? turnOn.mutate({}) : turnOff.mutate({}))}
      />
    </SettingRow>
  );
}

function LinkRow({ path }: { path: string }) {
  const show = useChangeToast((state) => state.show);
  const [confirming, setConfirming] = useState(false);
  const save = useSaveFeed();
  const regenerate = useMutation(regenerateCalendarFeedMutation());
  const url = feedUrl(path, window.location.origin);
  const copy = () =>
    void navigator.clipboard?.writeText(url).then(
      () => show("Feed link copied", null),
      () => show("Couldn't copy the link", null),
    );
  return (
    <SettingRow label="Feed link" data={url}>
      <Button className={SECONDARY_BUTTON} onPress={copy}>
        Copy link
      </Button>
      <Button className={SECONDARY_BUTTON} onPress={() => setConfirming(true)}>
        Regenerate…
      </Button>
      {confirming && (
        <ConfirmDialog
          title="Regenerate the feed link?"
          action="Regenerate"
          tone="plain"
          groups={[]}
          choice={
            <p className="type-body text-(--text-secondary)">
              The current link stops working. Calendars subscribed to it stop updating until you
              subscribe again with the new one.
            </p>
          }
          onConfirm={async () => {
            save(await regenerate.mutateAsync({}));
            show("New feed link made", null);
          }}
          onClose={() => setConfirming(false)}
        />
      )}
    </SettingRow>
  );
}

function FlagRow({ feed, flag, label }: { feed: CalendarFeedRead; flag: Flag; label: string }) {
  const save = useSaveFeed();
  const fail = useChangeToast((state) => state.fail);
  const update = useMutation({
    ...updateCalendarFeedMutation(),
    onSuccess: (data) => save(data),
    onError: (error) => fail("Couldn't save that.", error),
  });
  return (
    <SettingRow label={label}>
      <FeedSwitch
        label={label}
        isSelected={feed[flag]}
        isDisabled={update.isPending}
        onChange={(on) => update.mutate({ body: { [flag]: on } })}
      />
    </SettingRow>
  );
}

const INBOX = "inbox";

function ImportIcsRow() {
  const areas = useQuery(listLifeAreasOptions()).data ?? [];
  const [target, setTarget] = useState<string>(INBOX);
  const queryClient = useQueryClient();
  const show = useChangeToast((state) => state.show);
  const fail = useChangeToast((state) => state.fail);
  const importing = useMutation({
    mutationFn: async (content: string) => {
      const { data } = await importIcs({
        body: { content, life_area_id: target === INBOX ? null : target },
        throwOnError: true,
      });
      return data;
    },
    onSuccess: async (data) => {
      show(icsImportMessage(data), null);
      await queryClient.invalidateQueries();
    },
    onError: (error) => fail("Couldn't import that calendar.", error),
  });
  const titles = new Map(areas.map((area) => [area.id, area.title]));
  return (
    <SettingRow label="Import a calendar file" data="Events from an .ics file, added once">
      <SelectMenu
        label="Import into"
        value={target}
        options={[INBOX, ...areas.map((area) => area.id)]}
        format={(id) => (id === INBOX ? "Inbox" : (titles.get(id) ?? "Life area"))}
        onChange={setTarget}
      />
      <FileButton
        label="Import .ics…"
        accept=".ics,text/calendar"
        onFile={async (file) => importing.mutate(await file.text())}
      />
    </SettingRow>
  );
}

function ExportIcsRow() {
  const exporting = useDownload(async () => {
    const result = await exportEventsIcs({ throwOnError: true, parseAs: "blob" });
    return { data: result.data as unknown as Blob, response: result.response };
  }, "evern-events.ics");
  return (
    <SettingRow label="Export events" data="An .ics file for any calendar app">
      <Button
        className={SECONDARY_BUTTON}
        isPending={exporting.isPending}
        onPress={() => exporting.mutate()}
      >
        Export .ics
      </Button>
    </SettingRow>
  );
}
