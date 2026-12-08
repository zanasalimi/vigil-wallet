import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';

import { defineWakeTask, wakeTaskName } from './backgroundTask';
import { createWakeDeps } from './wakeDeps';
import { loadWakeSources } from './loadWakeSources';

// Expo runs the task in a headless launch that loads the bundle without a screen, so the
// definition has to happen when the entry file requires this module, not inside a component.
if (Platform.OS === 'android' || Platform.OS === 'ios') {
  defineWakeTask({
    taskManager: TaskManager,
    results: Notifications.BackgroundNotificationTaskResult,
    load: async () => {
      const sources = await loadWakeSources();
      return sources === null ? null : createWakeDeps(sources);
    },
    isForeground: () => AppState.currentState === 'active',
  });
  // Without the task the app still polls, so a failed registration needs no user-visible reaction.
  Notifications.registerTaskAsync(wakeTaskName).catch(() => undefined);
}
