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
