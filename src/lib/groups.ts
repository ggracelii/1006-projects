/** Short label for Group columns: "Group 001" → "001". Other names are shown as they are. */
export const groupLabel = (name: string) => name.replace(/^group\s+/i, '');

/** Test groups (Group 999) are left out of totals and counts. */
export const isTestGroup = (name: string) => groupLabel(name) === '999';

/** "1 test group" / "2 test groups", or '' when there are none. */
export const testGroupNote = (n: number) => (n ? `${n} test group${n === 1 ? '' : 's'}` : '');

/** Test student profiles (gll2114-test, cdm6-test, foa2008-test) never go in score exports, whatever group they're in. */
export const isTestStudent = (uni: string | null | undefined) => /-test$/i.test((uni ?? '').trim());
