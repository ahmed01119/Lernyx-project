// Egypt's 27 governorates (M5.1). Codes are stored; names are shown. Never rename a code.

export const GOVERNORATES = [
  { code: 'CAIRO', ar: 'القاهرة', en: 'Cairo' },
  { code: 'GIZA', ar: 'الجيزة', en: 'Giza' },
  { code: 'ALEXANDRIA', ar: 'الإسكندرية', en: 'Alexandria' },
  { code: 'QALYUBIA', ar: 'القليوبية', en: 'Qalyubia' },
  { code: 'SHARQIA', ar: 'الشرقية', en: 'Sharqia' },
  { code: 'DAKAHLIA', ar: 'الدقهلية', en: 'Dakahlia' },
  { code: 'GHARBIA', ar: 'الغربية', en: 'Gharbia' },
  { code: 'MONUFIA', ar: 'المنوفية', en: 'Monufia' },
  { code: 'BEHEIRA', ar: 'البحيرة', en: 'Beheira' },
  { code: 'KAFR_EL_SHEIKH', ar: 'كفر الشيخ', en: 'Kafr El Sheikh' },
  { code: 'DAMIETTA', ar: 'دمياط', en: 'Damietta' },
  { code: 'PORT_SAID', ar: 'بورسعيد', en: 'Port Said' },
  { code: 'ISMAILIA', ar: 'الإسماعيلية', en: 'Ismailia' },
  { code: 'SUEZ', ar: 'السويس', en: 'Suez' },
  { code: 'FAYOUM', ar: 'الفيوم', en: 'Fayoum' },
  { code: 'BENI_SUEF', ar: 'بني سويف', en: 'Beni Suef' },
  { code: 'MINYA', ar: 'المنيا', en: 'Minya' },
  { code: 'ASSIUT', ar: 'أسيوط', en: 'Assiut' },
  { code: 'SOHAG', ar: 'سوهاج', en: 'Sohag' },
  { code: 'QENA', ar: 'قنا', en: 'Qena' },
  { code: 'LUXOR', ar: 'الأقصر', en: 'Luxor' },
  { code: 'ASWAN', ar: 'أسوان', en: 'Aswan' },
  { code: 'RED_SEA', ar: 'البحر الأحمر', en: 'Red Sea' },
  { code: 'NEW_VALLEY', ar: 'الوادي الجديد', en: 'New Valley' },
  { code: 'MATROUH', ar: 'مطروح', en: 'Matrouh' },
  { code: 'NORTH_SINAI', ar: 'شمال سيناء', en: 'North Sinai' },
  { code: 'SOUTH_SINAI', ar: 'جنوب سيناء', en: 'South Sinai' },
] as const;

export type Governorate = (typeof GOVERNORATES)[number]['code'];

export const GOVERNORATE_CODES = GOVERNORATES.map((g) => g.code) as unknown as readonly [
  Governorate,
  ...Governorate[],
];
