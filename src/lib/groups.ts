/** Short label for Group columns: "Group 001" → "001". Other names are shown as they are. */
export const groupLabel = (name: string) => name.replace(/^group\s+/i, '');

/** Test groups (Group 999) are left out of totals and counts. */
export const isTestGroup = (name: string) => groupLabel(name) === '999';

/** "1 test group" / "2 test groups", or '' when there are none. */
export const testGroupNote = (n: number) => (n ? `${n} test group${n === 1 ? '' : 's'}` : '');
