// Template emails a TA sends from their own Gmail. The site never sends email itself:
// these build a Gmail compose link (students always in Bcc) that the TA reviews, edits and sends.

import { SITE_URL } from './supabase';

const TZ = 'America/New_York';
const longDay = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', month: 'short', day: 'numeric' });
const time = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const nbsp = (s: string) => s.replace(/[  ]/g, ' ');

/** "Thursday, Dec 10 at 11:59 PM" (Eastern) */
export function fmtLong(d: Date | string): string {
  return `${nbsp(longDay.format(new Date(d)))} at ${nbsp(time.format(new Date(d)))}`;
}

/** "Saturday, Dec 12 at 2:00–2:20 PM" (Eastern; same day assumed, as reviews are short) */
export function fmtLongRange(start: Date | string, end: Date | string): string {
  const s = nbsp(time.format(new Date(start)));
  const e = nbsp(time.format(new Date(end)));
  const left = s.slice(-2) === e.slice(-2) ? s.slice(0, -3) : s;
  return `${nbsp(longDay.format(new Date(start)))} at ${left}–${e}`;
}

export interface Email {
  subject: string;
  body: string;
}

const DEFAULT_LOCATION = 'CS@CU SLC in Schermerhorn';
const placeOf = (location: string) =>
  location.trim() === DEFAULT_LOCATION
    ? 'the CS@CU Student Learning Center on the third floor of Schermerhorn'
    : location.trim();

const scheduleLink = () => `${SITE_URL.replace(/\/$/, '')}/schedule`;

/**
 * Reminder for students who haven't entered availability.
 * `fromTa: false` is the head-TA version sent across all groups ("your TA" instead of "I").
 */
export function nudgeEmail(closesAt: string, { fromTa = true }: { fromTa?: boolean } = {}): Email {
  const ta = fromTa
    ? {
        confirm: 'I’ll confirm a time by email and Google Calendar invite',
        meet: 'Unless I tell you otherwise, we’ll meet at the CS@CU Student Learning Center on the third floor of Schermerhorn. I’ll let you know if the location changes.',
        share: 'if you’d like me to look at it before the review',
        help: 'please email me ASAP.',
      }
    : {
        confirm: 'your TA will confirm a time by email and Google Calendar invite',
        meet: 'Unless your TA tells you otherwise, reviews take place at the CS@CU Student Learning Center on the third floor of Schermerhorn. Your TA will let you know if the location changes.',
        share: 'if you’d like your TA to look at it before the review',
        help: 'please reply to this email ASAP.',
      };
  return {
    subject: '[ACTION REQUIRED] ENGI1006 Final Project Code Review',
    body: [
      'Hi there,',
      '',
      'If you are receiving this email, then you have not filled out your availability for the code review.',
      '',
      `Please enter your availability by ${fmtLong(closesAt)} (ET): ${scheduleLink()}`,
      '',
      'Sign in with your Columbia or Barnard Google account, then click/drag across the times you’re free. Your changes should save automatically.',
      '',
      'Please only mark times after you expect to have finished and submitted your project. Your review could be scheduled for the first slot you select. We can’t hold your code review until your project is complete and has been submitted.',
      '',
      `Once everyone in your group has entered their availability, ${ta.confirm}. The time will also appear on the site’s home page. ${ta.meet}`,
      '',
      'You can also use the site to:',
      '- See your group members, TA, and meeting time on Home',
      '- Check who has entered their times on Availability',
      `- Share a notebook or GitHub link through Files ${ta.share} (this does not count as your official project submission)`,
      '- Message the group through Thread',
      '- Set your preferred name and pronouns in Profile',
      '',
      `If your group details look wrong or you can’t sign in, ${ta.help}`,
      '',
      'Best,',
    ].join('\n'),
  };
}

/** Confirmation once the meeting time is set. */
export function confirmationEmail(meeting: { starts_at: string; ends_at: string; location: string }): Email {
  return {
    subject: 'ENGI1006 Code Review Scheduled',
    body: [
      'Hi there,',
      '',
      `I have scheduled your ENGI1006 Final Project code review for ${fmtLongRange(meeting.starts_at, meeting.ends_at)} (ET). This will take place in ${placeOf(meeting.location)}. I have also sent a Google Calendar invite for your reference.`,
      '',
      `You can also see the time on the site’s home page: ${SITE_URL.replace(/\/$/, '')}`,
      '',
      'Best,',
    ].join('\n'),
  };
}

/**
 * Gmail compose link. Students go in Bcc only, never To or Cc.
 * `account` opens it in that Google account when the TA is signed in to several.
 */
export function gmailComposeUrl(email: Email, bcc: string[], account?: string): string {
  const q = new URLSearchParams({ view: 'cm', fs: '1', su: email.subject, body: email.body });
  if (bcc.length) q.set('bcc', [...new Set(bcc)].join(','));
  if (account) q.set('authuser', account);
  return `https://mail.google.com/mail/?${q.toString()}`;
}
