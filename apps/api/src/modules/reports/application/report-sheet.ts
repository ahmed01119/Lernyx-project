import type { ReportLang } from '@edu/shared';
import ExcelJS from 'exceljs';

/** A column of a sheet: its header and width in characters. */
export interface SheetColumn {
  header: string;
  width: number;
  /** Shown as a number with this format (Excel's), e.g. `0.00` or `0"%"`. */
  numFmt?: string;
}

/**
 * One Excel sheet (M4.5a): a bold header row that stays on top while scrolling, right to left in
 * Arabic, filters on the header. Values are written as they are: numbers stay numbers.
 */
export async function sheetFile(
  lang: ReportLang,
  name: string,
  columns: SheetColumn[],
  rows: (string | number | null)[][],
): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  book.creator = 'Lernova';
  book.created = new Date();
  const sheet = book.addWorksheet(name.slice(0, 31), {
    views: [{ rightToLeft: lang === 'ar', state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = columns.map((c) => ({ header: c.header, width: c.width }));
  columns.forEach((c, i) => {
    if (c.numFmt) sheet.getColumn(i + 1).numFmt = c.numFmt;
  });
  const head = sheet.getRow(1);
  head.font = { bold: true };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F3F2' } };
  for (const row of rows) sheet.addRow(row);
  if (columns.length) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

/** Words in the sheets, in the reader's language. */
export const SHEET_WORDS = {
  ar: {
    students: 'الطلاب',
    marks: 'الدرجات',
    sales: 'المبيعات',
    name: 'الاسم',
    phone: 'الهاتف',
    email: 'البريد الإلكتروني',
    holds: 'الكورسات والكتب',
    lastDay: 'آخر يوم في الاشتراك',
    lifetime: 'دائم',
    progress: 'التقدم',
    lastWatched: 'آخر مشاهدة',
    average: 'متوسط الدرجات',
    outOf: 'من',
    date: 'التاريخ',
    source: 'الطريقة',
    kind: 'النوع',
    item: 'الكورس أو الكتاب',
    student: 'الطالب',
    amount: 'المبلغ (جنيه)',
    RECEIPT: 'تحويل',
    CODE: 'كود',
    MANUAL: 'إضافة يدوية',
    COURSE: 'كورس',
    BOOK: 'كتاب',
    BUNDLE: 'باقة',
    teachers: 'المدرسون',
    teacher: 'المدرس',
    owner: 'صاحب الحساب',
    address: 'العنوان',
    status: 'الحالة',
    studentsNow: 'الطلاب الآن',
    added: 'جدد في المدة',
    active: 'نشطون في المدة',
    storageUsed: 'المساحة المستخدمة (جيجابايت)',
    storageLimit: 'حد المساحة (جيجابايت)',
    plan: 'الباقة',
    planState: 'حالة الاشتراك',
    planEnds: 'نهاية الاشتراك',
    lastActive: 'آخر نشاط في المدة',
    PENDING_APPROVAL: 'ينتظر الموافقة',
    APPROVED: 'نشطة',
    REJECTED: 'مرفوضة',
    SUSPENDED: 'موقوفة',
    TRIAL: 'تجريبي',
    PAID: 'مدفوع',
    GRACE: 'فترة سماح',
    EXPIRED: 'منتهٍ',
    NONE: 'بلا اشتراك',
    payments: 'المدفوعات',
    months: 'المدة (شهور)',
    paymentKind: 'النوع',
    method: 'طريقة الدفع',
    reference: 'المرجع',
    recordedBy: 'سجلها',
    NEW_PAID: 'اشتراك جديد',
    RENEWAL: 'تجديد',
    INSTAPAY: 'إنستاباي',
    VODAFONE_CASH: 'فودافون كاش',
    BANK_TRANSFER: 'تحويل بنكي',
    CASH: 'نقدًا',
    OTHER: 'أخرى',
  },
  en: {
    students: 'Students',
    marks: 'Marks',
    sales: 'Sales',
    name: 'Name',
    phone: 'Phone',
    email: 'Email',
    holds: 'Courses and books',
    lastDay: 'Last day of access',
    lifetime: 'Lifetime',
    progress: 'Progress',
    lastWatched: 'Last watched',
    average: 'Average mark',
    outOf: 'out of',
    date: 'Date',
    source: 'How',
    kind: 'Kind',
    item: 'Course or book',
    student: 'Student',
    amount: 'Amount (EGP)',
    RECEIPT: 'Transfer',
    CODE: 'Code',
    MANUAL: 'Given by hand',
    COURSE: 'Course',
    BOOK: 'Book',
    BUNDLE: 'Bundle',
    teachers: 'Teachers',
    teacher: 'Teacher',
    owner: 'Account owner',
    address: 'Address',
    status: 'Status',
    studentsNow: 'Students now',
    added: 'New in the period',
    active: 'Active in the period',
    storageUsed: 'Storage used (GB)',
    storageLimit: 'Storage limit (GB)',
    plan: 'Plan',
    planState: 'Plan state',
    planEnds: 'Plan ends',
    lastActive: 'Last active in the period',
    PENDING_APPROVAL: 'Waiting for approval',
    APPROVED: 'Active',
    REJECTED: 'Rejected',
    SUSPENDED: 'Suspended',
    TRIAL: 'Trial',
    PAID: 'Paid',
    GRACE: 'Grace period',
    EXPIRED: 'Expired',
    NONE: 'No plan',
    payments: 'Payments',
    months: 'Months',
    paymentKind: 'Kind',
    method: 'Paid by',
    reference: 'Reference',
    recordedBy: 'Recorded by',
    NEW_PAID: 'New subscription',
    RENEWAL: 'Renewal',
    INSTAPAY: 'InstaPay',
    VODAFONE_CASH: 'Vodafone Cash',
    BANK_TRANSFER: 'Bank transfer',
    CASH: 'Cash',
    OTHER: 'Other',
  },
} as const;

/** A time as Egypt's wall clock, e.g. 2026-12-27 18:30. */
export function cairoTime(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${v('year')}-${v('month')}-${v('day')} ${v('hour')}:${v('minute')}`;
}
