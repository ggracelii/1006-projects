import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { gmailComposeUrl, type Email } from '../lib/email';
import { ConfirmButton } from './ui';

// Past this, Gmail may refuse the compose link, so the Bcc list is copied and pasted instead.
const MAX_URL = 6000;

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
          <p style={{ margin: 0 }}>
            Please <strong>adjust the date, time and location as needed</strong>, and <strong>make sure you sign off</strong> (check
            that your signature is there).
          </p>
        </>
      }
      confirmLabel="Open in Gmail"
      disabled={n === 0}
      confirmDisabled={!fits && !copied}
      onConfirm={() => {
        window.open(fits ? full : gmailComposeUrl(email, [], realProfile?.email), '_blank', 'noopener');
        onOpened?.();
      }}
    />
  );
}
