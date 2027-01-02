import type { Pool } from 'pg';
import { CodeVault } from '../../src/modules/commerce/domain/code-vault.js';

/**
 * A workspace with one of everything in it, written straight into the tables. Tests that ask the API
 * for another workspace's things need the things to be there: a 404 for an id that never existed
 * proves nothing.
 */
export interface People {
  owner: string;
  assistant: string;
  student: string;
  parent: string;
}

type Row = Record<string, unknown>;

export async function fillWorkspace(pool: Pool, workspace: string, people: People) {
  const add = async (table: string, row: Row, key = 'id') => {
    const all: Row = { workspace_id: workspace, ...row };
    const names = Object.keys(all);
    const { rows } = await pool.query<Record<string, string>>(
      `insert into ${table} (${names.join(', ')})
       values (${names.map((_, i) => `$${i + 1}`).join(', ')}) returning ${key} as key`,
      Object.values(all),
    );
    return rows[0].key;
  };
  const first = async (sql: string) => (await pool.query<{ id: string }>(sql)).rows[0].id;
  const { owner, student } = people;
  const vault = new CodeVault(process.env.DATA_ENCRYPTION_KEY!);
  const by = { created_by_user_id: owner };
  const whose = { student_user_id: student };
  const forever = { access_kind: 'FOREVER' };
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000);

  const grade = await first(
    `select id from grade_levels where is_active order by sort_order limit 1`,
  );
  const subject = await first(`select id from subjects where code = 'PHYSICS'`);
  const about = { grade_level_id: grade, subject_id: subject };
  await pool.query(
    `insert into academic_years (label, starts_on, ends_on, is_current)
     select '2026/2027', '2026-08-01', '2027-07-31', true
     where not exists (select 1 from academic_years where is_current)`,
  );
  const year = await first(`select id from academic_years where is_current`);

  // Content
  const course = await add('courses', {
    title: 'Mechanics',
    status: 'PUBLISHED',
    publish_at: at(-1),
    ...about,
    ...by,
  });
  const unit = await add('course_units', { course_id: course, title: 'Motion', position: 1 });
  let position = 0;
  const lessonOf = (kind: string) =>
    add('lessons', {
      course_id: course,
      unit_id: unit,
      title: `A lesson: ${kind}`,
      position: ++position,
      kind,
    });
  const lesson = await lessonOf('LESSON');
  const exam = await lessonOf('EXAM');
  const assignment = await lessonOf('ASSIGNMENT');
  const live = await lessonOf('LIVE');
  const file = (name: string, kind = 'DOCUMENT', status = 'READY') =>
    add('media_assets', {
      kind,
      status,
      provider: 'LOCAL',
      provider_ref: `${workspace}/${name}`,
      file_name: name,
      content_type: kind === 'VIDEO' ? 'video/mp4' : 'application/pdf',
      size_bytes: 1000,
      ...by,
    });
  const media = await file('lesson.pdf');
  await add('lesson_media', { lesson_id: lesson, media_asset_id: media, position: 1 });
  await add(
    'lesson_texts',
    { lesson_id: lesson, body: 'Speed.', updated_by_user_id: owner },
    'lesson_id',
  );

  const bookFile = await file('book.pdf');
  const book = await add('books', {
    title: 'The revision book',
    ...about,
    ...by,
    file_asset_id: bookFile,
    status: 'PUBLISHED',
    published_at: at(-1),
    page_count: 10,
    edition: 1,
  });
  await add('book_editions', {
    book_id: book,
    number: 1,
    file_asset_id: bookFile,
    page_count: 10,
    released_at: at(-1),
  });
  const bookUpload = await file('next.pdf', 'DOCUMENT', 'UPLOADING');
  const review = await add('course_reviews', {
    course_id: course,
    ...whose,
    stars: 4,
    comment: 'Good',
  });

  // Exams and homework
  await add('exams', { lesson_id: exam }, 'lesson_id');
  await add('assignments', { lesson_id: assignment }, 'lesson_id');
  const essay = () => add('questions', { kind: 'ESSAY', body: 'Find the speed.', ...by });
  const question = await essay();
  await add(
    'exam_questions',
    { exam_id: exam, question_id: question, points: 4, position: 1 },
    'question_id',
  );
  const bankQuestion = await essay();
  await add('bank_questions', { question_id: bankQuestion, ...about, points: 4 }, 'question_id');
  const draft = await add('question_drafts', {
    ...by,
    ...about,
    question: JSON.stringify({ kind: 'ESSAY', body: 'Find it.', explanation: '' }),
  });
  const attempt = await add('exam_attempts', {
    exam_id: exam,
    ...whose,
    number: 1,
    question_order: [question],
    option_order: '{}',
    submitted_at: at(-1),
    score: 0,
    max_score: 4,
    pending_essays: 1,
  });
  const answer = await add('attempt_answers', { attempt_id: attempt, question_id: question });
  const openAttempt = await add('exam_attempts', {
    exam_id: exam,
    ...whose,
    number: 2,
    question_order: [question],
    option_order: '{}',
  });
  const handIn = await add('hand_ins', {
    assignment_id: assignment,
    ...whose,
    submitted_at: at(-1),
    late: false,
  });
  const handInFile = await add('hand_in_files', {
    hand_in_id: handIn,
    media_asset_id: await file('answer.pdf'),
    position: 1,
  });

  // The live class and its recording
  await add('live_classes', { lesson_id: live, starts_at: at(0.1) }, 'lesson_id');
  const recording = await add('live_recordings', {
    lesson_id: live,
    media_asset_id: await file('class.mp4', 'VIDEO', 'UPLOADING'),
    user_id: owner,
  });

  // Selling
  const product = await add('products', {
    kind: 'COURSE',
    course_id: course,
    price_piasters: 30_000,
    ...forever,
    ...by,
  });
  await add('products', { kind: 'BOOK', book_id: book, price_piasters: 9_000, ...forever, ...by });
  const bundle = await add('bundles', { title: 'All of it', ...by });
  await add('bundle_items', { bundle_id: bundle, course_id: course, position: 1 });
  await add('bundle_items', { bundle_id: bundle, book_id: book, position: 2 });
  await add('products', {
    kind: 'BUNDLE',
    bundle_id: bundle,
    price_piasters: 35_000,
    ...forever,
    ...by,
  });
  const coupon = await add('coupons', {
    code: 'EID',
    kind: 'PERCENT',
    percent: 10,
    once_per_student: true,
    ...by,
  });
  const account = await add('transfer_accounts', {
    method: 'INSTAPAY',
    account: 'hany@instapay',
    holder_name: 'Hany Kamal',
    ...by,
  });
  const pay = (reference: string, row: Row) =>
    add('payment_requests', {
      ...whose,
      kind: 'COURSE',
      course_id: course,
      product_id: product,
      price_piasters: 30_000,
      ...forever,
      transfer_account_id: account,
      method: 'INSTAPAY',
      paid_to: 'hany@instapay',
      sender: '01012345678',
      reference,
      image_ref: `${workspace}/${reference}`,
      image_bytes: 1000,
      image_marks: '0'.repeat(24_576),
      image_faint: '0'.repeat(24_576),
      ...row,
    });
  const receipt = await pay('REF000001', {});
  const gift = await pay('REF000002', {
    gift: true,
    state: 'APPROVED',
    reviewed_at: at(-1),
    reviewed_by_user_id: owner,
  });
  const batch = await add('access_code_batches', {
    kind: 'COURSE',
    course_id: course,
    label: 'The shop',
    ...forever,
    count: 1,
    ...by,
  });
  const code = await add('access_codes', {
    batch_id: batch,
    code_hash: vault.hash(`${workspace}:1`),
    code_sealed: vault.seal('AAAABBBBABCD'),
    tail: 'ABCD',
  });
  await add('access_codes', {
    gift_payment_id: gift,
    code_hash: vault.hash(`${workspace}:2`),
    code_sealed: vault.seal('AAAABBBBEFGH'),
    tail: 'EFGH',
  });
  const grant = await add('access_grants', {
    ...whose,
    kind: 'COURSE',
    course_id: course,
    source: 'MANUAL',
    granted_by_user_id: owner,
  });
  await add('access_grants', {
    ...whose,
    kind: 'BOOK',
    book_id: book,
    edition: 1,
    source: 'MANUAL',
    granted_by_user_id: owner,
  });
  const plan = await add('installment_plans', {
    ...whose,
    kind: 'COURSE',
    course_id: course,
    product_id: product,
    total_piasters: 30_000,
    ...forever,
  });
  await add('installments', {
    plan_id: plan,
    no: 1,
    amount_piasters: 15_000,
    due_on: '2027-06-01',
  });
  const referral = await add('referrals', {
    inviter_user_id: student,
    friend_user_id: people.parent,
    kind: 'PERCENT',
    percent: 10,
    coupon_days: 30,
  });

  // Groups
  const branch = await add('branches', { name: 'Dokki', governorate: 'GIZA' });
  const room = await add('rooms', { branch_id: branch, name: 'Hall 1', seats: 30 });
  const groupOf = (name: string) =>
    add('study_groups', {
      name,
      teacher_user_id: owner,
      ...about,
      branch_id: branch,
      room_id: room,
      capacity: 20,
      mode: 'BOTH',
      payment_type: 'MONTHLY',
      price_piasters: 20_000,
      academic_year_id: year,
    });
  const group = await groupOf('Saturday');
  const otherGroup = await groupOf('Monday');
  const paper = await add('center_students', {
    full_name: 'Omar Adel',
    phone: '+201000000001',
    user_id: student,
    student_number: 1001,
    card_code: 'OMAR2345',
    ...by,
  });
  const enrollment = await add('group_enrollments', { group_id: group, student_id: paper, ...by });
  const waiting = await add('group_waitlist', {
    group_id: otherGroup,
    student_id: paper,
    status: 'OFFERED',
    offered_at: at(-1),
    offer_expires_at: at(24),
    ...by,
  });
  const booking = await add('group_bookings', {
    group_id: otherGroup,
    user_id: student,
    full_name: 'Omar Adel',
    phone: '+201000000001',
    kind: 'PLACE',
    expires_at: at(24),
  });
  const session = await add('group_sessions', {
    group_id: group,
    teacher_user_id: owner,
    starts_at: at(0.1),
    ends_at: at(1),
  });
  await add(
    'attendance_records',
    {
      session_id: session,
      student_id: paper,
      status: 'PRESENT',
      method: 'HAND',
      checked_in_at: at(0.1),
      marked_by_user_id: owner,
    },
    'session_id',
  );
  // Cash at the desk (M5.8)
  const due = await add('center_dues', {
    student_id: paper,
    group_id: group,
    enrollment_id: enrollment,
    kind: 'MONTH',
    month: '2027-01-01',
    due_on: at(-24),
    amount_piasters: 20_000,
  });
  const cashReceipt = await add('center_receipts', {
    number: 1,
    student_id: paper,
    amount_piasters: 20_000,
    method: 'CASH',
    collected_by_user_id: owner,
  });

  // Help, follow-up and the assistant
  const ticketOf = async (row: Row) => {
    const id = await add('tickets', { ...whose, message_count: 1, ...row });
    const message = await add('ticket_messages', {
      ticket_id: id,
      ...whose,
      author_user_id: student,
      from_team: false,
      body: 'Why is it 20?',
      picture_ref: `${workspace}/${id}`,
      picture_bytes: 1000,
    });
    return { id, message };
  };
  const help = await ticketOf({ course_id: course, about: JSON.stringify({ kind: 'COURSE' }) });
  const complaint = await ticketOf({ type: 'COMPLAINT', topic: 'PAYMENT' });
  const faq = await add('faqs', {
    course_id: course,
    question: 'Why?',
    answer: 'Because.',
    status: 'PUBLISHED',
  });
  await add('faq_requests', { faq_id: faq, ticket_id: help.id }, 'faq_id');
  const savedReply = await add('canned_responses', {
    title: 'Hello',
    body: 'Hello there',
    ...by,
    updated_by_user_id: owner,
  });
  await add('workspace_students', { ...whose });
  await add(
    'student_followups',
    { ...whose, holder_user_id: owner, held_at: at(-1) },
    'student_user_id',
  );
  const alert = await add('student_alerts', {
    ...whose,
    rule: 'LOW_SCORE',
    key: exam,
    course_id: course,
    details: '{}',
  });
  const note = await add('student_notes', { ...whose, author_user_id: owner, body: 'Shy' });
  const talk = await add('assistant_conversations', {
    ...whose,
    course_id: course,
    lesson_id: lesson,
    course_title: 'Mechanics',
    lesson_title: 'Speed',
    question_count: 1,
  });
  const talkQuestion = await add('assistant_questions', {
    conversation_id: talk,
    ...whose,
    body: 'What is speed?',
    outcome: 'ANSWERED',
    answer: 'Distance over time.',
  });

  const notification = await add('notifications', { user_id: student, kind: 'HELP_ANSWERED' });
  await add(
    'ai_settings',
    {
      faq_drafts: true,
      student_summaries: true,
      question_drafts: true,
      reply_drafts: true,
      student_assistant: true,
      changed_by_user_id: owner,
    },
    'workspace_id',
  );

  // The team
  const role = await add('workspace_roles', { name: 'Markers' });
  const teacher = await add('workspace_members', {
    user_id: people.assistant,
    is_teacher: true,
    extra_permissions: [],
  });
  const invitation = await add('workspace_invitations', {
    email: 'new.member@example.com',
    invited_by_user_id: owner,
    expires_at: at(24),
    as_teacher: true,
  });
  const watch = await add('watch_sessions', {
    user_id: student,
    media_asset_id: media,
    lesson_id: lesson,
  });

  return {
    account,
    cashReceipt,
    due,
    alert,
    answer,
    assignment,
    attempt,
    bankQuestion,
    batch,
    book,
    bookUpload,
    booking,
    branch,
    bundle,
    code,
    complaint: complaint.id,
    complaintMessage: complaint.message,
    coupon,
    course,
    draft,
    enrollment,
    exam,
    faq,
    gift,
    grade,
    grant,
    group,
    handIn,
    handInFile,
    help: help.id,
    helpMessage: help.message,
    invitation,
    lesson,
    live,
    media,
    note,
    notification,
    openAttempt,
    otherGroup,
    paper,
    plan,
    product,
    question,
    receipt,
    recording,
    referral,
    review,
    role,
    room,
    savedReply,
    session,
    student,
    subject,
    talk,
    talkQuestion,
    teacher,
    unit,
    waiting,
    watch,
    owner,
    parent: people.parent,
  };
}

export type FullWorkspace = Awaited<ReturnType<typeof fillWorkspace>>;
