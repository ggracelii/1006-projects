import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { emailHtml, gmailComposeUrl, plainBody, type Email } from '../lib/email';
import { ConfirmButton } from './ui';

// Past this, Gmail may refuse the compose link, so the Bcc list is copied and pasted instead.
const MAX_URL = 6000;

/** Puts the formatted email (lists, bold) on the clipboard for pasting into Gmail. False if the browser refused. */
async function copyFormatted(body: string): Promise<boolean> {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([emailHtml(body)], { type: 'text/html' }),
        'text/plain': new Blob([plainBody(body)], { type: 'text/plain' }),
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

/** Opens a template email in the sender's Gmail, students in Bcc only, after a reminder to check and sign it. */
export function EmailButton({
  label,
  email,
  recipients,
  onOpened,
}: {
  label: string;
  email: Email;
  recipients: { name: string; email: string }[];
  /** Called once the Gmail draft has been opened. */
  onOpened?: () => void;
}) {
  const { realProfile } = useAuth();
  const [copied, setCopied] = useState(false);
  const bcc = [...new Set(recipients.map((r) => r.email))];
  const full = gmailComposeUrl(email, bcc, realProfile?.email);
  const fits = full.length <= MAX_URL;
  const n = bcc.length;
  const copy = async () => {
    await navigator.clipboard.writeText(bcc.join(', '));
    setCopied(true);
  };
  return (
    <ConfirmButton
      label={label}
      title="This is a template email"
      body={
        <>
          <p style={{ margin: 0 }}>
            Gmail opens in a new tab with a draft to{' '}
            <strong>
              {n} student{n === 1 ? '' : 's'}
            </strong>{' '}
            in Bcc
            {n <= 12 ? ` (${recipients.map((r) => r.name).join(', ')})` : ''}. Nothing is sent until you press Send.
          </p>
          {!fits && (
            <p style={{ margin: 0 }}>
              That's too many addresses to fill in automatically. <strong>Copy the Bcc list</strong>, then paste it into the draft's Bcc
              field (not To or Cc).{' '}
              <button type="button" onClick={copy}>
                {copied ? 'Copied' : 'Copy Bcc list'}
              </button>
            </p>
          )}
          {fits && (
            <p style={{ margin: 0 }}>
              The email text is <strong>copied with its formatting</strong> (lists, bold). In the draft,{' '}
              <strong>click in the message and press ⌘V</strong> (Ctrl+V on Windows) to paste it.
            </p>
          )}
          <p style={{ margin: 0 }}>
            Please <strong>adjust the date, time and location as needed</strong>, and <strong>make sure you sign off</strong> (check that
            your signature is there).
          </p>
        </>
      }
      confirmLabel="Open in Gmail"
      disabled={n === 0}
      confirmDisabled={!fits && !copied}
      onConfirm={() => {
        if (!fits) {
          // The clipboard holds the Bcc list here, so the body goes in the link as plain text.
          window.open(gmailComposeUrl(email, [], realProfile?.email), '_blank', 'noopener');
          onOpened?.();
          return;
        }
        // Start the copy and open Gmail in the same click: opening it later (after the copy) gets the tab
        // stopped by the popup blocker, and opening it first stalls the copy. Browsers without rich
        // clipboard support get the plain-text body in the link instead.
        if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
          window.open(full, '_blank', 'noopener');
        } else {
          void copyFormatted(email.body);
          window.open(gmailComposeUrl({ ...email, body: '' }, bcc, realProfile?.email), '_blank', 'noopener');
        }
        onOpened?.();
      }}
    />
  );
}
