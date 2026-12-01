import { Alert, Button, Modal, Switch } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { browserTimeZone } from "../../apiClient";
import { APP_NAME } from "../../brand";
import {
  completeOnboardingMutation,
  getSettingsQueryKey,
} from "../../client/@tanstack/react-query.gen";
import { TimeZoneField } from "../../components/TimeZoneField";
import { errorMessage } from "../../errors";
import { MODULES, type ModuleKey, useModules } from "../../stores/modulesStore";

function ToggleRow({
  label,
  description,
  isSelected,
  onChange,
}: {
  label: string;
  description: string;
  isSelected: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-4 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="type-body font-medium text-(--text-primary)">{label}</span>
        <span className="type-meta text-(--text-tertiary)">{description}</span>
      </div>
      <Switch size="sm" aria-label={label} isSelected={isSelected} onChange={onChange}>
        <Switch.Content>
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
        </Switch.Content>
      </Switch>
    </div>
  );
}

/**
 * A new account's first screen: confirm the time zone, pick the optional modules, and
 * choose whether to start with an example workspace. It can't be dismissed, but the
 * defaults are fine as they are: "Get started" saves the answers.
 */
export function WelcomeDialog({ savedZone }: { savedZone: string }) {
  const queryClient = useQueryClient();
  const setModule = useModules((state) => state.setEnabled);
  const [zone, setZone] = useState(() => browserTimeZone() ?? savedZone);
  const [modules, setModules] = useState<Record<ModuleKey, boolean>>(
    () => useModules.getState().enabled,
  );
  const [starter, setStarter] = useState(true);
  const finish = useMutation({
    ...completeOnboardingMutation(),
    onSuccess: (settings) => {
      for (const module of MODULES) setModule(module.key, modules[module.key]);
      queryClient.setQueryData(getSettingsQueryKey(), settings);
      void queryClient.invalidateQueries();
    },
  });
  const example = modules.routines
    ? 'Three life areas, a "Get started" project and a morning routine.'
    : 'Three life areas and a "Get started" project.';

  return (
    <Modal.Backdrop
      isOpen
      isDismissable={false}
      isKeyboardDismissDisabled
      className="bg-[rgb(17_24_39/0.32)]"
    >
      <Modal.Container scroll="inside">
        <Modal.Dialog className="w-[480px] max-w-[calc(100vw-32px)] gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay)">
          <Modal.Header className="flex flex-col items-start gap-1 border-b border-(--border-default) px-5 pt-4 pb-3">
            <Modal.Heading className="type-panel-title text-(--text-primary)">
              Welcome to {APP_NAME}
            </Modal.Heading>
            <p className="type-meta text-(--text-secondary)">
              Three quick choices. You can change them later in Settings.
            </p>
          </Modal.Header>
          <Modal.Body className="m-0 flex flex-col gap-4 px-5 pt-3 pb-4">
            <section aria-label="Your time zone" className="flex flex-col gap-1.5">
              <h3 className="type-label text-(--text-tertiary)">Your time zone</h3>
              <TimeZoneField value={zone} onChange={setZone} />
              <p className="type-meta text-(--text-tertiary)">Today and reminders follow it.</p>
            </section>
            <section aria-label="Modules" className="flex flex-col">
              <h3 className="type-label text-(--text-tertiary)">Modules</h3>
              {MODULES.map((module) => (
                <ToggleRow
                  key={module.key}
                  label={module.label}
                  description={module.description}
                  isSelected={modules[module.key]}
                  onChange={(on) => setModules((current) => ({ ...current, [module.key]: on }))}
                />
              ))}
            </section>
            <section aria-label="Start with" className="flex flex-col">
              <h3 className="type-label text-(--text-tertiary)">Start with</h3>
              <ToggleRow
                label="An example workspace"
                description={`${example} Edit or delete them anytime.`}
                isSelected={starter}
                onChange={setStarter}
              />
            </section>
            {finish.error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{errorMessage(finish.error)}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </Modal.Body>
          <Modal.Footer className="m-0 flex justify-end gap-2 border-t border-(--border-default) px-5 py-3">
            <Button
              className="bg-brand-700 text-white"
              isPending={finish.isPending}
              onPress={() =>
                finish.mutate({
                  body: { timezone: zone, enabled_modules: modules, starter_workspace: starter },
                })
              }
            >
              Get started
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
