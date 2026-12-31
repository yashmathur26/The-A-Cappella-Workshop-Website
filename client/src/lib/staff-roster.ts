// Teacher / TA roster for the Lexington A Cappella Workshop, organized by week.
// Structure (who teaches/TAs which week) is editorial and lives here.
//
// Photos and full names are DATA-DRIVEN so uploads flow in automatically:
//   • Headshots live in `Website Pictures Lexington/staff/<key>.jpg` and are
//     resolved via import.meta.glob — dropping a file in makes it appear, no
//     code change. `scripts/staff-sync` keeps that folder in sync with the
//     Google Form Drive folder (see scripts/staff-sync/README.md).
//   • Every person always has an image there: a real headshot, or a name-card
//     placeholder ("<Name> — PHOTO COMING SOON") the sync generates.
//   • Surnames come from `staff/names.json` (written by the sync from the
//     uploaded filename), so a person's full name appears once they upload.

import { settings, type StaffPerson, type StaffSetting } from "@shared/site-settings";
import namesData from "../../../Website Pictures Lexington/staff/names.json";

const FULL_NAMES = namesData as Record<string, string>;

// Auto-import every image in the staff folder, keyed by filename (minus ext).
const photoModules = import.meta.glob(
  "../../../Website Pictures Lexington/staff/*.{jpg,jpeg,png,JPG,PNG,JPEG}",
  { eager: true, import: "default" },
) as Record<string, string>;

const PHOTOS: Record<string, string> = {};
for (const [path, url] of Object.entries(photoModules)) {
  const key = path.split("/").pop()!.replace(/\.[^.]+$/, "").toLowerCase();
  PHOTOS[key] = url;
}

export type StaffRole = "teacher" | "ta";

export interface StaffMember {
  /** Stable id; also the photo filename (staff/<key>.jpg). */
  key: string;
  /** Display name — full name once a photo is uploaded, else first name. */
  name: string;
  /** Headshot or name-card image URL. */
  photo?: string;
}

export interface StaffGroup {
  id: string;
  /** "Week 1", or whatever the admin page calls it. */
  title: string;
  dates: string;
  venue: string;
  teachers: StaffMember[];
  tas: StaffMember[];
}

// key -> first name from the schedule (fallback until a surname is known).
const FIRST: Record<string, string> = {
  aman: "Aman", helene: "Helene", abigail: "Abigail",
  rohan: "Rohan", izzi: "Izzi", luke: "Luke", palin: "Palin",
  soham: "Soham", vivian: "Vivian", shriya: "Shriya",
  diya: "Diya", iris: "Iris", krish: "Krish",
  amal: "Amal", niva: "Niva",
  maggie: "Maggie", laila: "Laila", tate: "Tate",
  julian: "Julian", anaya: "Anaya", henry: "Henry",
  lucas: "Lucas", enkhjin: "Enkhjin", ayla: "Ayla", aydin: "Aydin",
  nishka: "Nishka", will: "Will", ella: "Ella",
  sofia: "Sofia", elliot: "Elliot", rowan: "Rowan",
};

// Full names supplied manually for people who haven't uploaded a photo (so
// names.json has no entry yet). From the staff roster doc. Once someone uploads
// a photo, names.json (built from their filename) takes precedence.
const MANUAL_NAMES: Record<string, string> = {
  shriya: "Shriya Jha",
  krish: "Krish Mathur",
  lucas: "Lucas Waller",
  ella: "Ella Harrower",
  maggie: "Maggie Radcliffe",
  izzi: "Izzi Schuman-Olivier",
};

/** Build a person from their key, resolving current name + photo. */
function p(key: string): StaffMember {
  return {
    key,
    name: FULL_NAMES[key] ?? MANUAL_NAMES[key] ?? FIRST[key] ?? key,
    photo: PHOTOS[key],
  };
}

const ROSTER: StaffGroup[] = [
  {
    id: "lex-wk1",
    title: "Week 1",
    dates: "July 27–31, 2026",
    venue: "Temple Emunah",
    teachers: [p("aman"), p("helene"), p("abigail")],
    tas: [p("rohan"), p("izzi"), p("luke"), p("palin")],
  },
  {
    id: "lex-wk2",
    title: "Week 2",
    dates: "August 3–7, 2026",
    venue: "Follen Church",
    teachers: [p("soham"), p("vivian"), p("shriya")],
    tas: [p("diya"), p("iris"), p("krish")],
  },
  {
    id: "lex-wk3",
    title: "Week 3",
    dates: "August 10–14, 2026",
    venue: "Temple Emunah",
    teachers: [p("amal"), p("niva")],
    tas: [p("maggie"), p("laila"), p("tate")],
  },
  {
    id: "lex-wk4",
    title: "Week 4",
    dates: "August 17–21, 2026",
    venue: "Temple Emunah",
    teachers: [p("julian"), p("anaya"), p("henry")],
    tas: [p("lucas"), p("enkhjin"), p("ayla"), p("aydin")],
  },
  {
    id: "lex-wk5",
    title: "Week 5",
    dates: "August 24–28, 2026",
    venue: "Follen Church",
    teachers: [p("nishka"), p("will"), p("niva")],
    tas: [p("ella"), p("sofia"), p("elliot"), p("rowan"), p("izzi")],
  },
];

/** The staff page as it came, for the admin page to start from. */
export const DEFAULT_STAFF: StaffSetting = ROSTER.map(({ title, dates, venue, teachers, tas }) => {
  const plain = (people: StaffMember[]) => people.map(({ key, name }) => ({ key, name }));
  return { title, dates, venue, teachers: plain(teachers), tas: plain(tas) };
});

/** An uploaded picture, or the headshot that came with the website. */
export const staffPhoto = (person: StaffPerson) => person.photo || (person.key ? PHOTOS[person.key] : undefined);

/** Who to show on the site: the admin page's list, or the one above. */
export function getRoster(): StaffGroup[] {
  if (!settings.staff) return ROSTER;
  const people = (list: StaffPerson[]) => list.map((x) => ({ key: x.key ?? x.photo ?? x.name, name: x.name, photo: staffPhoto(x) }));
  return settings.staff.map((g, i) => ({ ...g, id: String(i), teachers: people(g.teachers), tas: people(g.tas) }));
}

/** Initials for the monogram fallback (only if an image is ever missing). */
export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
