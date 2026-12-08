/** Background jobs run in the Node runtime only (see jobs.ts). */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startJobs } = await import('./jobs');
    startJobs();
  }
}
