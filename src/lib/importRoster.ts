import { csvObjects } from './csv';

export type Role = 'student' | 'ta' | 'admin';

export interface PersonRow {
  uni: string;
  email: string;
  legal_name: string;
  role: Role;
}
export interface GroupRow {
  group_name: string;
  member_emails: string[];
  ta_email: string;
  project_title: string;
}
export interface ImportPreview {
  people: PersonRow[];
  groups: GroupRow[];
  errors: string[];
  warnings: string[];
}

const EMAIL_RE = /^[^@\s]+@(columbia|barnard|tc\.columbia)\.edu$/;

/**
 * Validate people.csv (uni,email,legal_name,role) and groups.csv
 * (group_name,member_emails,ta_email,project_title). `existing` is the current
 * roster, so groups may reference people already imported earlier.
 */
export function previewImport(
  peopleCsv: string,
  groupsCsv: string,
  existing: { email: string; uni: string; role: Role }[] = [],
): ImportPreview {
  const errors: string[] = [];
  const warnings: string[] = [];
  const people: PersonRow[] = [];

  const rawPeople = peopleCsv.trim() ? csvObjects(peopleCsv) : [];
  if (rawPeople.length && !('email' in rawPeople[0] && 'uni' in rawPeople[0] && 'legal_name' in rawPeople[0] && 'role' in rawPeople[0])) {
    errors.push('people.csv needs the columns: uni, email, legal_name, role');
  } else {
    const seenEmail = new Map<string, number>();
    const seenUni = new Map<string, number>();
    rawPeople.forEach((r, i) => {
      const line = i + 2;
      const email = r.email.toLowerCase();
      const uni = r.uni.toLowerCase();
      const role = r.role.toLowerCase() as Role;
      if (!EMAIL_RE.test(email)) errors.push(`people.csv line ${line}: "${r.email}" must be a columbia.edu, barnard.edu or tc.columbia.edu address`);
      if (!uni) errors.push(`people.csv line ${line}: missing UNI`);
      if (!r.legal_name) errors.push(`people.csv line ${line}: missing legal name`);
      if (!['student', 'ta', 'admin'].includes(role))
        errors.push(`people.csv line ${line}: role must be student, ta or admin (got "${r.role}")`);
      if (seenEmail.has(email)) errors.push(`people.csv line ${line}: duplicate email ${email} (also line ${seenEmail.get(email)})`);
      if (uni && seenUni.has(uni)) errors.push(`people.csv line ${line}: duplicate UNI ${uni} (also line ${seenUni.get(uni)})`);
      const clash = existing.find((e) => e.uni === uni && e.email !== email);
      if (clash) errors.push(`people.csv line ${line}: UNI ${uni} already belongs to ${clash.email}`);
      seenEmail.set(email, line);
      if (uni) seenUni.set(uni, line);
      people.push({ uni, email, legal_name: r.legal_name, role });
    });
  }

  const known = new Map<string, Role>();
  for (const e of existing) known.set(e.email, e.role);
  for (const p of people) known.set(p.email, p.role);

  const groups: GroupRow[] = [];
  const rawGroups = groupsCsv.trim() ? csvObjects(groupsCsv) : [];
  if (rawGroups.length && !('group_name' in rawGroups[0] && 'member_emails' in rawGroups[0])) {
    errors.push('groups.csv needs the columns: group_name, member_emails, ta_email, project_title');
  } else {
    const studentGroup = new Map<string, string>();
    const seenGroup = new Set<string>();
    rawGroups.forEach((r, i) => {
      const line = i + 2;
      const name = r.group_name;
      if (!name) errors.push(`groups.csv line ${line}: missing group name`);
      if (seenGroup.has(name)) errors.push(`groups.csv line ${line}: group "${name}" is listed twice`);
      seenGroup.add(name);
      const members = r.member_emails
        .split(';')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (members.length === 0) errors.push(`groups.csv line ${line}: "${name}" has no members`);
      if (members.length > 4) warnings.push(`groups.csv line ${line}: "${name}" has ${members.length} members`);
      for (const m of members) {
        const role = known.get(m);
        if (!role) errors.push(`groups.csv line ${line}: unknown email ${m} (not in people.csv or the roster)`);
        else if (role !== 'student') errors.push(`groups.csv line ${line}: ${m} is a ${role}, not a student`);
        const prev = studentGroup.get(m);
        if (prev && prev !== name) errors.push(`groups.csv line ${line}: ${m} is in two groups ("${prev}" and "${name}")`);
        studentGroup.set(m, name);
      }
      const ta = (r.ta_email ?? '').toLowerCase();
      if (!ta) errors.push(`groups.csv line ${line}: "${name}" has no TA`);
      else if (!known.get(ta)) errors.push(`groups.csv line ${line}: unknown TA email ${ta}`);
      else if (known.get(ta) === 'student') errors.push(`groups.csv line ${line}: TA ${ta} is listed as a student`);
      groups.push({ group_name: name, member_emails: members, ta_email: ta, project_title: r.project_title ?? '' });
    });
  }

  if (!rawPeople.length && !rawGroups.length) errors.push('Choose at least one CSV file.');
  return { people, groups, errors, warnings };
}
