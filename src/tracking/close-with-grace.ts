/** Closes; what is still open after `graceMs` is terminated. */
export async function closeWithGrace(
  close: () => Promise<void>,
  terminate: () => void,
  graceMs: number,
): Promise<void> {
  const timer = setTimeout(terminate, graceMs);
  try {
    await close();
  } finally {
    clearTimeout(timer);
  }
}
