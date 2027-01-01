import { ACCOUNT_CLOSURE_DAYS, KEPT_FOR, STUDENT_DEVICES } from '@edu/shared';

export type LegalDocument = 'privacy' | 'terms';

export interface LegalSection {
  title: string;
  /** Each one a paragraph, or an item where `list` says so. */
  body: string[];
  list?: boolean;
}

export interface LegalText {
  intro: string;
  sections: LegalSection[];
}

/*
 * The words of both pages (requirements 10.85), apart from the interface's texts so that they load
 * only where they are read. They say only what the platform does: whoever adds a feature that
 * keeps, sends or deletes something else changes them, and POLICY_VERSION in @edu/shared.
 */

const { watchHistoryMonths, activityLogYears, paymentsYears, backupDays } = KEPT_FOR;

const privacyAr: LegalText = {
  intro:
    'تشرح هذه الصفحة ما نجمعه من بيانات في موقع ليرنُفا وتطبيقه، ولماذا، ومن يراه، ومتى يُمسح. إن كان عمرك أقل من 18 سنة فاقرأها مع ولي أمرك.',
  sections: [
    {
      title: 'ما نجمعه',
      list: true,
      body: [
        'الحساب: الاسم، ورقم الموبايل أو البريد الإلكتروني، والصف والنظام الدراسي، وكلمة المرور بصورة مشفرة لا يمكن قراءتها.',
        'الدراسة: الدروس والكتب التي فتحتها وتقدمك فيها، وإجابات الامتحانات والواجبات ودرجاتها، وحضور الحصص والمجموعات.',
        'ما ترسله: الأسئلة والشكاوى والتقييمات، وصور الحلول والملفات التي ترفعها، وصورة حسابك إن أضفتها.',
        'الدفع: ما اشتريته وقيمته، وصورة إيصال التحويل ورقم العملية. لا نطلب رقم بطاقتك ولا نحفظه.',
        'الأجهزة: نوع الجهاز واسمه وآخر استخدام له، لأن لعدد الأجهزة حدًا. وعنوان الإنترنت ونوع المتصفح عند مشاهدة الفيديو وعند العمليات المهمة على الحساب.',
        'الحصص المباشرة: صوت الطالب عندما يسمح له المدرس بالكلام ويفتح الميكروفون. وإذا سجّل المدرس الحصة فقد يظهر هذا الصوت في التسجيل.',
      ],
    },
    {
      title: 'لماذا نستخدمه',
      body: [
        'لنفتح لك ما اشتركت فيه، ونحفظ تقدمك ودرجاتك، ونوصل أسئلتك إلى مدرسك، ونرسل أكواد الدخول والتنبيهات، ونحمي الحسابات والمحتوى من إساءة الاستخدام.',
        'لا نبيع بياناتك، ولا نعرض إعلانات، ولا نتتبعك في مواقع أو تطبيقات أخرى.',
      ],
    },
    {
      title: 'من يراه',
      list: true,
      body: [
        'مدرسك أو السنتر الذي تدرس فيه وفريقه: ما يخص دراستك ومدفوعاتك عندهم فقط، لا عند غيرهم.',
        'ولي الأمر المرتبط بحسابك: حضورك ودروسك ودرجاتك.',
        'فريق ليرنُفا: عند الحاجة إلى تشغيل المنصة أو حل مشكلة أو مراجعة شكوى أو خطر على طالب.',
        'الجهات الرسمية: إذا ألزمنا القانون بذلك.',
      ],
    },
    {
      title: 'الشركات التي تساعدنا',
      body: [
        'تمر بعض البيانات بشركات تقدم لنا خدمة محددة، وقد تكون خوادمها خارج مصر:',
        'شركات الاستضافة والتخزين: تحفظ بيانات المنصة وملفاتها ونسخها الاحتياطية المشفرة.',
        'Meta (واتساب) وResend: إرسال أكواد الدخول والرسائل إلى رقمك أو بريدك.',
        'LiveKit: نقل صوت الحصص المباشرة وصورتها.',
        'Bunny: حفظ فيديوهات الدروس وعرضها بجودات مختلفة. يصل جهازك بخوادمها مباشرة عند المشاهدة، فترى عنوان الإنترنت الخاص به، ولا نرسل إليها اسمك أو رقمك.',
        'Google (Firebase) وApple: توصيل إشعارات التطبيق إلى هاتفك.',
        'Sentry: تقارير أعطال البرنامج، بعد حذف البيانات الشخصية منها.',
        'Anthropic: عندما يستخدم المدرس الذكاء الاصطناعي في كتابة مسودة أو ملخص، نرسل ما يلزم لها دون اسم الطالب أو رقمه أو صورته. وقد يشمل ذلك نص السؤال الذي أرسله الطالب أو درجاته. أما مساعد الطالب فلا يعمل إلا إذا فعّله ولي الأمر، بعد أن يقرأ ما يُرسل.',
      ],
    },
    {
      title: 'مدة الحفظ',
      list: true,
      body: [
        `سجل مشاهدة الفيديو، ومعه عنوان الإنترنت ونوع المتصفح: ${watchHistoryMonths} شهرًا، ثم يُمسح. يبقى تقدمك في الدروس.`,
        `سجل النشاط والأمان: ${activityLogYears} سنوات، ثم يُمسح في نهاية الشهر.`,
        `المدفوعات والإيصالات: ${paymentsYears} سنوات على الأقل، للمراجعة المالية.`,
        'الحساب وبيانات الدراسة: ما دام الحساب مفتوحًا.',
        `النسخ الاحتياطية: ${backupDays} يومًا، ثم تُمسح. لذلك يبقى ما يُمسح من المنصة في النسخ المشفرة هذه المدة.`,
      ],
    },
    {
      title: 'حذف الحساب',
      body: [
        `يمكنك حذف حسابك بنفسك من صفحة «حسابي». يُغلق فورًا، ويمكنك استرجاعه خلال ${ACCOUNT_CLOSURE_DAYS} يومًا، ثم يُمسح اسمك ورقمك وبريدك وصورتك نهائيًا.`,
        'تبقى المدفوعات والدرجات والإجابات والرسائل وسجل النشاط مرتبطة بحساب بلا اسم. وقد يبقى ما كتبته بنفسك داخل رسالة أو ما يظهر في صورة أرسلتها.',
        'إذا اضطررنا إلى استرجاع نسخة احتياطية، نمسح من جديد الحسابات التي مُسحت بعدها قبل أن تعود المنصة إلى العمل.',
      ],
    },
    {
      title: 'حقوقك',
      body: [
        'لك أن تعرف ما نحفظه عنك، وأن تطلب تصحيحه أو نسخة منه أو حذفه. وتنزّل نسخة من بياناتك بنفسك من صفحة «حسابي». ولولي الأمر أن يطلب ذلك عن أبنائه القصّر. راسلنا على البريد المذكور في آخر الصفحة، وقد نطلب ما يثبت أن الحساب لك.',
      ],
    },
    {
      title: 'ما يُحفظ على جهازك',
      body: [
        'نحفظ على جهازك ما يبقيك مسجل الدخول، ومعه اللغة والمظهر اللذان اخترتهما. لا نستخدم ملفات تعريف ارتباط للإعلانات.',
      ],
    },
    {
      title: 'الحماية',
      body: [
        'الاتصال بالمنصة مشفر، ولا يصل كل مدرس إلا إلى بيانات طلابه. ومع ذلك لا توجد خدمة آمنة تمامًا، فاختر كلمة مرور قوية ولا تعطها لأحد.',
      ],
    },
    {
      title: 'تغيير هذه السياسة',
      body: ['إذا تغير ما نجمعه أو طريقة استخدامه نحدّث هذه الصفحة وتاريخها.'],
    },
  ],
};

const privacyEn: LegalText = {
  intro:
    "This page explains what data we collect on Lernova's website and app, why, who sees it, and when it is deleted. If you are under 18, read it with your parent or guardian.",
  sections: [
    {
      title: 'What we collect',
      list: true,
      body: [
        'Your account: name, mobile number or email, grade and education system, and your password in a scrambled form that cannot be read back.',
        'Your study: the lessons and books you opened and your progress in them, your exam and assignment answers and marks, and your attendance in classes and groups.',
        'What you send: questions, complaints and ratings, photos of your solutions and files you upload, and your profile photo if you add one.',
        'Payment: what you bought and its price, the picture of your transfer receipt and its operation number. We never ask for your card number or keep it.',
        'Devices: the type and name of each device and when it was last used, because there is a limit on devices. Also your internet address and browser when you watch a video, and when something important happens on the account.',
        "Live classes: a student's voice, when the teacher lets them speak and they open the microphone. If the teacher records the class, that voice may be in the recording.",
      ],
    },
    {
      title: 'What we use it for',
      body: [
        'To open what you signed up for, keep your progress and marks, take your questions to your teacher, send sign-in codes and notifications, and protect accounts and content from misuse.',
        'We do not sell your data, show ads, or follow you on other sites or apps.',
      ],
    },
    {
      title: 'Who sees it',
      list: true,
      body: [
        'Your teacher or center and their team: only what concerns your study and payments with them, not with others.',
        'A parent linked to your account: your attendance, lessons and marks.',
        "Lernova's team: when needed to run the platform, solve a problem, or look into a complaint or a danger to a student.",
        'The authorities: when the law requires it.',
      ],
    },
    {
      title: 'Companies that help us',
      body: [
        'Some data passes through companies that each do one job for us. Their servers may be outside Egypt:',
        "Hosting and storage companies: keep the platform's data and files, and their encrypted backups.",
        'Meta (WhatsApp) and Resend: send sign-in codes and messages to your number or email.',
        'LiveKit: carries the sound and picture of live classes.',
        "Bunny: keeps lesson videos and sends them in several qualities. Your device connects to its servers when you watch, so it sees your device's internet address. We do not send it your name or number.",
        "Google (Firebase) and Apple: deliver the app's notifications to your phone.",
        'Sentry: receives reports of software errors, with personal data removed.',
        "Anthropic: when a teacher uses AI for a draft or a summary, we send what it needs, without the student's name, number or picture. That may include the words of a question the student sent, or their marks. The student's own assistant works only if a parent turns it on, after reading what is sent.",
      ],
    },
    {
      title: 'How long we keep it',
      list: true,
      body: [
        `The history of videos watched, with the internet address and browser: ${watchHistoryMonths} months, then it is deleted. Your progress in lessons stays.`,
        `The activity and security log: ${activityLogYears} years, then it is deleted at the end of the month.`,
        `Payments and receipts: at least ${paymentsYears} years, for financial records.`,
        'Your account and study data: as long as the account is open.',
        `Backups: ${backupDays} days, then they are deleted. What is erased from the platform stays in the encrypted backups for that long.`,
      ],
    },
    {
      title: 'Deleting your account',
      body: [
        `You can delete your account yourself from "My account". It closes at once, you can bring it back within ${ACCOUNT_CLOSURE_DAYS} days, and then your name, number, email and photo are erased for good.`,
        'Payments, marks, answers, messages and the activity log stay, tied to an account with no name. What you wrote yourself in a message, or what shows in a picture you sent, may stay as it is.',
        'If we ever have to go back to a backup, accounts erased since it was made are erased again before the platform opens.',
      ],
    },
    {
      title: 'Your rights',
      body: [
        'You may ask what we keep about you, and ask us to correct it, give you a copy, or delete it. You can download a copy yourself from the account page. A parent may ask for a child under 18. Write to the email at the end of this page. We may ask for proof that the account is yours.',
      ],
    },
    {
      title: 'What is kept on your device',
      body: [
        'We keep on your device what holds you signed in, with the language and appearance you chose. We use no advertising cookies.',
      ],
    },
    {
      title: 'Protection',
      body: [
        "The connection to the platform is encrypted, and each teacher reaches only their own students' data. Still, no service is perfectly safe: choose a strong password and give it to nobody.",
      ],
    },
    {
      title: 'Changes to this policy',
      body: ['If what we collect or how we use it changes, we update this page and its date.'],
    },
  ],
};

const termsAr: LegalText = {
  intro:
    'هذه شروط استخدام موقع ليرنُفا وتطبيقه. إنشاء حساب يعني موافقتك عليها. إن كان عمرك أقل من 18 سنة فاستخدم المنصة بعلم ولي أمرك وموافقته.',
  sections: [
    {
      title: 'ما هي ليرنُفا',
      body: [
        'ليرنُفا منصة يقدم عليها المدرسون والمراكز كورسات وكتبًا وامتحانات وحصصًا لطلابهم. المدرس أو السنتر هو المسؤول عن محتواه ومواعيده وأسعاره، وليرنُفا مسؤولة عن تشغيل المنصة.',
      ],
    },
    {
      title: 'حسابك',
      list: true,
      body: [
        'اكتب بيانات صحيحة، ولا تنشئ حسابًا باسم شخص آخر.',
        `الحساب لشخص واحد. لا تشارك كلمة المرور أو كود الدخول مع أحد. وللطالب ${STUDENT_DEVICES} أجهزة على الأكثر.`,
        'أخبرنا إذا شككت أن أحدًا دخل إلى حسابك.',
      ],
    },
    {
      title: 'الشراء والاسترداد',
      body: [
        'تدفع ثمن الكورس أو الكتاب أو المجموعة إلى المدرس أو السنتر مباشرة، وهو من يراجع الدفع ويفتح لك المحتوى للمدة المكتوبة عند الشراء.',
        'طلب الاسترداد يكون من المدرس أو السنتر الذي دفعت له. وإذا لم تصلا إلى حل فأرسل إلينا شكوى من المنصة.',
      ],
    },
    {
      title: 'المحتوى وحقوقه',
      body: [
        'الدروس والكتب والامتحانات ملك أصحابها، ويُفتح لك استخدامها لدراستك أنت فقط. لا يجوز نسخها أو تصويرها أو تسجيلها أو نشرها أو بيعها أو مشاركتها.',
        'قد يظهر اسمك وآخر أرقام موبايلك على الفيديو والكتاب لمعرفة مصدر أي نسخة مسربة.',
      ],
    },
    {
      title: 'ما لا يُسمح به',
      list: true,
      body: [
        'الإساءة أو التهديد أو التحرش، أو إرسال محتوى غير لائق في الأسئلة أو الحصص.',
        'الغش في الامتحانات، أو أن يحلها شخص بدلًا منك.',
        'محاولة الدخول إلى حسابات الآخرين أو بياناتهم، أو تعطيل المنصة، أو تجاوز حمايتها.',
      ],
    },
    {
      title: 'المدرسون والمراكز',
      list: true,
      body: [
        'تبقى حقوق ما ترفعه لك، وتسمح لليرنُفا بحفظه وعرضه لطلابك.',
        'ارفع ما تملك حق استخدامه فقط، وتأكد من صحة أسعارك وما تعد به.',
        'استخدم بيانات طلابك للتدريس لهم فقط، ولا تعطها لغير فريقك.',
        'حدود الخطة وسعرها ومدتها مكتوبة عند الاشتراك فيها.',
      ],
    },
    {
      title: 'إيقاف الحساب',
      body: [
        'قد نوقف حسابًا أو نحذف محتوى يخالف هذه الشروط أو القانون. وللمدرس أو السنتر أن يخرج طالبًا من مساحته. يمكنك الاعتراض بمراسلتنا.',
        'لك أن تحذف حسابك في أي وقت من صفحة «حسابي».',
      ],
    },
    {
      title: 'حدود المسؤولية',
      body: [
        'نعمل على أن تبقى المنصة متاحة، لكنها قد تتوقف للصيانة أو لعطل. ولا نضمن نتيجة دراسية معينة. ولا نتحمل ما ينشأ عن محتوى المدرس أو السنتر أو اتفاقك معه، في حدود ما يسمح به القانون.',
      ],
    },
    {
      title: 'تغيير الشروط والقانون المطبق',
      body: ['إذا غيّرنا هذه الشروط نحدّث هذه الصفحة وتاريخها. يُطبق على هذه الشروط القانون المصري.'],
    },
  ],
};

const termsEn: LegalText = {
  intro:
    "These are the terms for using Lernova's website and app. Creating an account means you accept them. If you are under 18, use the platform with your parent's or guardian's knowledge and consent.",
  sections: [
    {
      title: 'What Lernova is',
      body: [
        'Lernova is a platform where teachers and centers offer courses, books, exams and classes to their students. The teacher or center is responsible for their content, times and prices. Lernova is responsible for running the platform.',
      ],
    },
    {
      title: 'Your account',
      list: true,
      body: [
        "Give correct details, and do not create an account in someone else's name.",
        `An account is for one person. Share your password or sign-in code with nobody. A student may use up to ${STUDENT_DEVICES} devices.`,
        'Tell us if you suspect that someone got into your account.',
      ],
    },
    {
      title: 'Buying and refunds',
      body: [
        'You pay for a course, book or group directly to the teacher or center. They check the payment and open the content to you for the time shown when you buy.',
        'Ask the teacher or center you paid for a refund. If you cannot agree, send us a complaint on the platform.',
      ],
    },
    {
      title: 'Content and its rights',
      body: [
        'Lessons, books and exams belong to their owners, and are opened to you for your own study only. Copying, photographing, recording, publishing, selling or sharing them is not allowed.',
        'Your name and the last digits of your number may show on videos and books, to trace a leaked copy.',
      ],
    },
    {
      title: 'What is not allowed',
      list: true,
      body: [
        'Abuse, threats or harassment, or sending indecent content in questions or classes.',
        'Cheating in exams, or having somebody else take them for you.',
        "Trying to get into other people's accounts or data, to disrupt the platform, or to get around its protection.",
      ],
    },
    {
      title: 'Teachers and centers',
      list: true,
      body: [
        'What you upload stays yours, and you let Lernova keep it and show it to your students.',
        'Upload only what you have the right to use, and make sure your prices and promises are correct.',
        "Use your students' data only to teach them, and give it to nobody outside your team.",
        "A plan's limits, price and length are shown when you subscribe to it.",
      ],
    },
    {
      title: 'Stopping an account',
      body: [
        'We may stop an account or remove content that breaks these terms or the law. A teacher or center may remove a student from their workspace. You can object by writing to us.',
        'You may delete your account at any time from "My account".',
      ],
    },
    {
      title: 'Limits of responsibility',
      body: [
        "We work to keep the platform available, but it may stop for maintenance or a fault. We do not promise a certain result in your studies. As far as the law allows, we do not answer for a teacher's or center's content, or for your agreement with them.",
      ],
    },
    {
      title: 'Changes and the law that applies',
      body: [
        'If we change these terms, we update this page and its date. Egyptian law applies to these terms.',
      ],
    },
  ],
};

export const LEGAL_TEXTS: Record<LegalDocument, Record<'ar' | 'en', LegalText>> = {
  privacy: { ar: privacyAr, en: privacyEn },
  terms: { ar: termsAr, en: termsEn },
};
