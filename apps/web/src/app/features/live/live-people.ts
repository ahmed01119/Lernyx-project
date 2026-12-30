/** Someone in the room, as its page shows them. */
export interface LivePerson {
  id: string;
  name: string;
  host: boolean;
  me: boolean;
  /** Their hand is raised. */
  hand: boolean;
  /** Let to speak. */
  speaker: boolean;
  /** Their microphone is on. */
  mic: boolean;
  /** Heard right now. */
  talking: boolean;
}

/** The teacher first, then raised hands, then those let to speak, then the rest by name. */
export function orderPeople(people: LivePerson[]): LivePerson[] {
  const rank = (p: LivePerson) => (p.host ? 0 : p.hand ? 1 : p.speaker ? 2 : 3);
  return [...people].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'ar'));
}

/** The team listening in (`<user>:preview`) is not a student: nobody lets them speak. */
export function isStudent(person: LivePerson): boolean {
  return !person.host && !person.id.includes(':');
}
