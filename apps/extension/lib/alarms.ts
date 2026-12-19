/**
 * Periodic alarms set when the worker starts.
 *
 * Creating an alarm under a name that exists replaces it and restarts its
 * timer. In Chrome the worker stops when idle and an alarm starts it again,
 * so an alarm created at every start with a one-minute delay fires a minute
 * after every start: the worker woke about every minute for good, and the
 * longer delays (3, 5, 60 minutes) never came round at all.
 *
 * keepAlarm creates the alarm only when it is missing or its period changed,
 * so its timer runs on across worker starts.
 */
export interface AlarmInfo {
  periodInMinutes: number;
  delayInMinutes?: number;
}

export interface AlarmsApi {
  get(name: string): Promise<{ periodInMinutes?: number } | undefined>;
  create(name: string, info: AlarmInfo): Promise<void> | void;
}

/** Returns whether the alarm was (re)created. */
export async function keepAlarm(alarms: AlarmsApi, name: string, info: AlarmInfo): Promise<boolean> {
  const existing = await alarms.get(name);
  if (existing?.periodInMinutes === info.periodInMinutes) return false;
  await alarms.create(name, info);
  return true;
}
