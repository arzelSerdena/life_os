import { Switch } from "@heroui/react";
import { useState } from "react";
import { useReminders } from "../../stores/remindersStore";
import { askForNotifications, notificationPermission } from "../blocks/blockAlarms";
import { LEAD_MINUTES, type LeadMinutes } from "../reminders/reminders";
import { SelectMenu, SettingRow } from "./controls";

function leadLabel(minutes: LeadMinutes): string {
  return minutes === 0 ? "At the start" : `${minutes} min before`;
}

const PERMISSION_NOTE: Record<ReturnType<typeof notificationPermission>, string | null> = {
  granted: "System notifications on",
  default: null,
  denied: "Notifications are blocked in this browser; reminders show in the app only",
  unsupported: "This browser has no notifications; reminders show in the app only",
};

/** Settings › Reminders: on or off for this device, and how early. Turning them on is the
 * only place the browser is asked for notification permission. */
export function RemindersSection() {
  const enabled = useReminders((state) => state.enabled);
  const leadMinutes = useReminders((state) => state.leadMinutes);
  const setEnabled = useReminders((state) => state.setEnabled);
  const setLeadMinutes = useReminders((state) => state.setLeadMinutes);
  const [permission, setPermission] = useState(notificationPermission);

  const toggle = (on: boolean) => {
    setEnabled(on);
    if (!on) return;
    void askForNotifications().then(setPermission);
  };

  return (
    <>
      <SettingRow
        label="Remind me about timed tasks and events"
        data={enabled ? PERMISSION_NOTE[permission] : "On this device, while the app is open"}
        isError={enabled && permission === "denied"}
      >
        <Switch size="sm" aria-label="Reminders" isSelected={enabled} onChange={toggle}>
          <Switch.Content>
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
          </Switch.Content>
        </Switch>
      </SettingRow>
      <SettingRow label="When">
        <SelectMenu
          label="Remind me"
          value={leadMinutes}
          options={LEAD_MINUTES}
          format={leadLabel}
          isDisabled={!enabled}
          onChange={setLeadMinutes}
        />
      </SettingRow>
    </>
  );
}
