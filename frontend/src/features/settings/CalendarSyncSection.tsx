import { Button, Switch } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  getCalendarFeedOptions,
  getCalendarFeedQueryKey,
  listLifeAreasOptions,
  regenerateCalendarFeedMutation,
  turnOffCalendarFeedMutation,
  updateCalendarFeedMutation,
} from "../../client/@tanstack/react-query.gen";
import { exportEventsIcs, importIcs } from "../../client/sdk.gen";
import type { CalendarFeedRead, CalendarFeedUpdate } from "../../client/types.gen";
import { useChangeToast } from "../../stores/changeToastStore";
import { ConfirmDialog } from "../confirming/ConfirmDialog";
import { SECONDARY_BUTTON, SelectMenu, SettingRow } from "./controls";
import { FileButton, useDownload } from "./ImportExportSection";
import { feedUrl, icsImportMessage } from "./settings";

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
    </>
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
