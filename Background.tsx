import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { useEffect } from 'react';

export default function Background() {
  useEffect(() => {
    // Remove the old scheduled test request on devices upgrading in place.
    const task = 'background-fetch-task';
    void TaskManager.isTaskRegisteredAsync(task)
      .then(registered => registered ? BackgroundTask.unregisterTaskAsync(task) : undefined)
      .catch(() => console.warn('Unable to unregister legacy background task'));
  }, []);
  return null;
}
