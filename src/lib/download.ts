/**
 * Save a file with the given name. Browsers fall back to a random name (the blob's id, e.g.
 * "06174b45-….csv") when they can't use the link's download name, which happens if the object URL is
 * revoked before the download has started. So: a named File, a link kept in the page during the click,
 * and the URL released only after a minute.
 */
export function downloadFile(filename: string, data: BlobPart, type: string) {
  const file = new File([data], filename, { type });
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.setAttribute('download', filename);
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}

type SavePicker = (opts: {
  suggestedName: string;
  types?: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable: () => Promise<{ write: (d: BlobPart) => Promise<void>; close: () => Promise<void> }> }>;

/**
 * Exports: where the browser has a Save dialog (Chrome, Edge), open it with the name filled in, then write the
 * file. Unlike a link download, extensions that manage downloads can't rename it. The dialog opens first,
 * while the click still counts, and `produce` builds the file after. Elsewhere, a normal download.
 * Returns false if the person cancelled the dialog.
 */
export async function saveFile(filename: string, type: string, produce: () => Promise<BlobPart>): Promise<boolean> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (!picker) {
    downloadFile(filename, await produce(), type);
    return true;
  }
  const ext = filename.slice(filename.lastIndexOf('.'));
  let handle;
  try {
    handle = await picker({
      suggestedName: filename,
      types: [{ description: ext.slice(1).toUpperCase() + ' file', accept: { [type.split(';')[0]]: [ext] } }],
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return false;
    throw e;
  }
  const data = await produce();
  const w = await handle.createWritable();
  await w.write(new Blob([data], { type }));
  await w.close();
  return true;
}
