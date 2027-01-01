import { Button, Group, Modal, Text } from '@mantine/core';
import { useWarnAboutChange } from '@refinedev/core';
import { useEffect } from 'react';
import { useBeforeUnload, useBlocker, useLocation } from 'react-router';

import { losesUnsavedChanges } from '../lib/unsaved-changes';

function ForgetOnLeave() {
  const { setWarnWhen } = useWarnAboutChange();
  useEffect(() => () => setWarnWhen(false), [setWarnWhen]);

  return null;
}

export function UnsavedChangesGuard() {
  const { pathname } = useLocation();
  const { warnWhen: unsaved, setWarnWhen } = useWarnAboutChange();
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) =>
    losesUnsavedChanges({
      unsaved,
      from: currentLocation.pathname,
      to: nextLocation.pathname,
      action: historyAction,
    }),
  );
  useBeforeUnload((event) => {
    if (unsaved) {
      event.preventDefault();
    }
  });

  const stay = () => blocker.reset?.();
  const leave = () => {
    setWarnWhen(false);
    blocker.proceed?.();
  };

  return (
    <>
      <ForgetOnLeave key={pathname} />
      <Modal
        opened={blocker.state === 'blocked'}
        onClose={stay}
        title="Leave with unsaved changes?"
        centered
      >
        <Text size="sm">Your unsaved changes on this page will be lost.</Text>
        <Group position="right" spacing="sm" mt="md">
          <Button variant="default" onClick={stay} data-autofocus>
            Stay
          </Button>
          <Button color="red" onClick={leave}>
            Leave
          </Button>
        </Group>
      </Modal>
    </>
  );
}
