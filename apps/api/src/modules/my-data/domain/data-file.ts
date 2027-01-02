import type { MyData } from '../infrastructure/my-data.repository.js';

type Locale = 'ar' | 'en';

/** The file's own words: it is read outside the site, long after. */
const TEXTS = {
  title: ['بياناتك في ليرنُفا', 'Your data on Lernova'],
  made: ['أُنشئ الملف في', 'Made on'],
  about: [
    'هذا الملف لك وحدك، فاحفظه في مكان آمن. ليس فيه ما يكتبه فريق المدرس لنفسه من ملاحظات، ولا بيانات أي شخص آخر. الصور والملفات التي أرسلتها ليست فيه، ويمكنك فتحها من الموقع.',
    'This file is for you alone: keep it somewhere safe. It leaves out notes a teacher’s team keeps to itself, and other people’s details. Pictures and files you sent are not in it; you can open them on the site.',
  ],
  profile: ['الحساب', 'Account'],
  name: ['الاسم', 'Name'],
  phone: ['الموبايل', 'Mobile'],
  email: ['البريد الإلكتروني', 'Email'],
  grade: ['الصف', 'Grade'],
  since: ['تاريخ إنشاء الحساب', 'Account opened'],
  consents: ['ما وافقت عليه', 'What you agreed to'],
  document: ['المستند', 'Document'],
  version: ['الإصدار', 'Version'],
  date: ['التاريخ', 'Date'],
  TERMS: ['شروط الاستخدام', 'Terms of use'],
  PRIVACY: ['سياسة الخصوصية', 'Privacy policy'],
  devices: ['الأجهزة', 'Devices'],
  device: ['الجهاز', 'Device'],
  added: ['أُضيف في', 'Added'],
  lastSeen: ['آخر استخدام', 'Last used'],
  ended: ['انتهى في', 'Ended'],
  family: ['ربط أولياء الأمور', 'Parent links'],
  link: ['الربط', 'Link'],
  asParent: ['تتابع طالبًا', 'You follow a student'],
  asStudent: ['يتابعك ولي أمر', 'A parent follows you'],
  from: ['منذ', 'Since'],
  teams: ['مساحات عمل أنت في فريقها', 'Workspaces you work in'],
  workspace: ['المدرس أو السنتر', 'Teacher or center'],
  role: ['الدور', 'Role'],
  owner: ['صاحب المساحة', 'Owner'],
  member: ['عضو في الفريق', 'Team member'],
  teachers: ['مدرسوك', 'Your teachers'],
  centers: ['المراكز التي تدرس فيها', 'Centers you study at'],
  center: ['المركز', 'Center'],
  number: ['رقم الطالب', 'Student number'],
  groups: ['مجموعاتك في المراكز', 'Your center groups'],
  group: ['المجموعة', 'Group'],
  attendance: ['حضورك في المراكز', 'Your attendance at centers'],
  session: ['الحصة', 'Session'],
  status: ['الحالة', 'Status'],
  PRESENT: ['حاضر', 'Present'],
  LATE: ['متأخر', 'Late'],
  ABSENT: ['غائب', 'Absent'],
  EXCUSED: ['بعذر', 'Excused'],
  access: ['الكورسات والكتب', 'Courses and books'],
  item: ['العنوان', 'Title'],
  source: ['كيف فُتح', 'Opened by'],
  MANUAL: ['المدرس', 'The teacher'],
  CODE: ['كود', 'A code'],
  RECEIPT: ['إيصال دفع', 'A payment receipt'],
  until: ['حتى', 'Until'],
  open: ['بلا نهاية', 'No end'],
  progress: ['الدروس', 'Lessons'],
  course: ['الكورس', 'Course'],
  lesson: ['الدرس', 'Lesson'],
  percent: ['ما شاهدته', 'Watched'],
  completed: ['اكتمل في', 'Completed'],
  marks: ['درجات الامتحانات والواجبات', 'Exam and assignment marks'],
  mark: ['الدرجة', 'Mark'],
  notYet: ['لم تُعلن بعد', 'Not out yet'],
  handedIn: ['الواجبات التي سلّمتها', 'Assignments you handed in'],
  note: ['ملاحظة المدرس لك', 'The teacher’s note to you'],
  written: ['إجاباتك المكتوبة', 'Your written answers'],
  answer: ['الإجابة', 'Answer'],
  payments: ['المدفوعات', 'Payments'],
  amount: ['المبلغ بالجنيه', 'Amount (EGP)'],
  method: ['الطريقة', 'Method'],
  INSTAPAY: ['إنستاباي', 'InstaPay'],
  VODAFONE_CASH: ['فودافون كاش', 'Vodafone Cash'],
  sender: ['المرسِل', 'Sender'],
  reference: ['رقم العملية', 'Reference'],
  state: ['الحالة', 'State'],
  PENDING: ['قيد المراجعة', 'Being reviewed'],
  APPROVED: ['مقبول', 'Accepted'],
  REJECTED: ['مرفوض', 'Refused'],
  CANCELLED: ['ملغى', 'Cancelled'],
  messages: ['الرسائل', 'Messages'],
  writer: ['الكاتب', 'From'],
  you: ['أنت', 'You'],
  team: ['فريق المدرس', 'The teacher’s team'],
  platform: ['ليرنُفا', 'Lernova'],
  message: ['الرسالة', 'Message'],
  picture: ['[صورة]', '[picture]'],
  assistant: ['أسئلتك للمساعد الذكي', 'Your questions to the AI assistant'],
  question: ['السؤال', 'Question'],
  reviews: ['تقييماتك', 'Your ratings'],
  stars: ['النجوم', 'Stars'],
  comment: ['التعليق', 'Comment'],
  reply: ['رد المدرس', 'The teacher’s reply'],
} as const satisfies Record<string, readonly [string, string]>;
type Text = keyof typeof TEXTS;
type Cell = string | number | null | undefined;

const escape = (value: Cell) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** One web page with everything in tables and nothing loaded from outside: it opens anywhere. */
export function dataFile(data: MyData, locale: Locale, now: Date): string {
  const t = (key: Text) => TEXTS[key][locale === 'ar' ? 0 : 1];
  const format = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Cairo',
  });
  const date = (at: Date | null) => (at ? format.format(at) : '');
  const mark = (score: number | null, max: number | null, whole = true) =>
    score === null || !whole ? t('notYet') : `${score} / ${max}`;

  const table = (title: Text, heads: Text[], rows: Cell[][]) =>
    rows.length === 0
      ? ''
      : `<h2>${escape(t(title))}</h2><div><table><thead><tr>${heads
          .map((head) => `<th>${escape(t(head))}</th>`)
          .join('')}</tr></thead><tbody>${rows
          .map(
            (row) =>
              `<tr>${row.map((cell) => `<td><bdi>${escape(cell)}</bdi></td>`).join('')}</tr>`,
          )
          .join('')}</tbody></table></div>`;

  const { profile } = data;
  const account: [Text, Cell][] = [
    ['name', profile.fullName],
    ['phone', profile.phone],
    ['email', profile.email],
    ['grade', locale === 'ar' ? profile.gradeAr : profile.gradeEn],
    ['since', date(profile.createdAt)],
  ];
  const sections = [
    `<h2>${t('profile')}</h2><dl>${account
      .filter(([, value]) => value)
      .map(([key, value]) => `<dt>${t(key)}</dt><dd><bdi>${escape(value)}</bdi></dd>`)
      .join('')}</dl>`,
    table(
      'teachers',
      ['workspace', 'from', 'ended'],
      data.teachers.map((r) => [r.workspace, date(r.from), date(r.removedAt)]),
    ),
    table(
      'centers',
      ['center', 'number', 'from'],
      data.centers.map((r) => [r.workspace, r.number, date(r.from)]),
    ),
    table(
      'groups',
      ['group', 'center', 'from', 'ended'],
      data.groups.map((r) => [r.group, r.workspace, date(r.from), date(r.endedAt)]),
    ),
    table(
      'attendance',
      ['session', 'group', 'center', 'status'],
      data.attendance.map((r) => [date(r.at), r.group, r.workspace, t(r.status)]),
    ),
    table(
      'access',
      ['item', 'workspace', 'source', 'from', 'until', 'ended'],
      data.access.map((r) => [
        r.title,
        r.workspace,
        t(r.source),
        date(r.from),
        r.endsOn ?? t('open'),
        date(r.revokedAt),
      ]),
    ),
    table(
      'progress',
      ['lesson', 'course', 'percent', 'completed'],
      data.progress.map((r) => [r.lesson, r.course, `${r.percent}%`, date(r.completedAt)]),
    ),
    table(
      'marks',
      ['item', 'course', 'mark', 'date'],
      data.marks.map((r) => [
        r.title,
        r.course,
        mark(r.score, r.maxScore, r.pendingEssays === 0),
        date(r.submittedAt),
      ]),
    ),
    table(
      'handedIn',
      ['item', 'course', 'mark', 'note', 'date'],
      data.handedIn.map((r) => [
        r.title,
        r.course,
        mark(r.score, r.maxScore),
        r.note,
        date(r.submittedAt),
      ]),
    ),
    table(
      'written',
      ['item', 'answer', 'date'],
      data.written.map((r) => [r.title, r.text, date(r.at)]),
    ),
    table(
      'payments',
      ['item', 'workspace', 'amount', 'method', 'sender', 'reference', 'state', 'date'],
      data.payments.map((r) => [
        r.title,
        r.workspace,
        r.piasters / 100,
        t(r.method),
        r.sender,
        r.reference,
        t(r.state),
        date(r.at),
      ]),
    ),
    table(
      'messages',
      ['workspace', 'writer', 'message', 'date'],
      data.messages.map((r) => [
        r.workspace,
        t(r.mine ? 'you' : r.fromPlatform ? 'platform' : 'team'),
        [r.body, r.picture ? t('picture') : ''].filter(Boolean).join(' '),
        date(r.at),
      ]),
    ),
    table(
      'assistant',
      ['lesson', 'question', 'answer', 'date'],
      data.assistant.map((r) => [
        r.lesson,
        r.question,
        [r.answer, r.added].filter(Boolean).join('\n\n'),
        date(r.at),
      ]),
    ),
    table(
      'reviews',
      ['course', 'stars', 'comment', 'reply', 'date'],
      data.reviews.map((r) => [r.course, r.stars, r.comment, r.reply, date(r.at)]),
    ),
    table(
      'teams',
      ['workspace', 'role', 'from', 'ended'],
      data.teams.map((r) => [
        r.workspace,
        t(r.owner ? 'owner' : 'member'),
        date(r.from),
        date(r.removedAt),
      ]),
    ),
    table(
      'family',
      ['link', 'from', 'ended'],
      data.family.map((r) => [
        t(r.asParent ? 'asParent' : 'asStudent'),
        date(r.from),
        date(r.endedAt),
      ]),
    ),
    table(
      'devices',
      ['device', 'added', 'lastSeen', 'ended'],
      data.devices.map((r) => [r.label, date(r.addedAt), date(r.lastSeenAt), date(r.removedAt)]),
    ),
    table(
      'consents',
      ['document', 'version', 'date'],
      data.consents.map((r) => [t(r.document), r.version, date(r.at)]),
    ),
  ];
  return `<!doctype html>
<html lang="${locale}" dir="${locale === 'ar' ? 'rtl' : 'ltr'}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${t('title')}</title>
<style>
body{font:15px/1.7 system-ui,"Segoe UI",Tahoma,sans-serif;max-width:1000px;margin:32px auto;padding:0 16px;color:#1c1e1e}
h1{font-size:24px;margin:0}h2{font-size:18px;margin:32px 0 8px}p{color:#555}
div{overflow-x:auto}table{border-collapse:collapse;width:100%}
th,td{text-align:start;vertical-align:top;padding:6px 10px;border:1px solid #ddd;white-space:pre-wrap}th{background:#f4f4f4}
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0}dt{color:#555}dd{margin:0}
</style>
<h1>${t('title')}</h1>
<p>${t('made')} ${date(now)}</p>
<p>${t('about')}</p>
${sections.filter(Boolean).join('\n')}
</html>
`;
}
