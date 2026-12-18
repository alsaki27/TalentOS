export function isEasyApplyRecheckTick(cron: string, scheduledTime: number): boolean {
  return cron === "* * * * *" && new Date(scheduledTime).getUTCMinutes() % 5 === 0;
}
