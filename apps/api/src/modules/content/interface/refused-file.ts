import type { Request, Response } from 'express';
import type { AppError } from '../../../common/errors/app-error.js';

const WORDS = {
  FILE_BEING_SCANNED: {
    ar: 'نفحص هذا الملف الآن. أعد فتحه بعد دقيقة.',
    en: 'We are checking this file. Open it again in a minute.',
  },
  FILE_INFECTED: {
    ar: 'حُذف هذا الملف لأن به ما قد يضر جهازك.',
    en: 'This file was deleted: it held something harmful.',
  },
};

/**
 * Files are opened in a tab of their own or as a picture in a page, where nobody would see an
 * error's JSON. So the words go where the file would have been. False: nothing was answered.
 */
export function answerRefused(error: AppError, req: Request, res: Response): boolean {
  const words = WORDS[error.code as keyof typeof WORDS];
  if (!words) return false;
  const accept = req.header('accept') ?? '';
  const page = accept.includes('text/html');
  if (!page && !accept.startsWith('image/')) return false;
  res.status(error.status);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Security-Policy',
    "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  );
  if (page) {
    res.type('html').send(`<!doctype html>
<html lang="ar" dir="rtl">
<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Lernova</title>
<body style="font:18px/1.7 system-ui,sans-serif;text-align:center;margin:20vh 24px">
<p>${words.ar}</p><p lang="en" dir="ltr">${words.en}</p>
</body></html>`);
  } else {
    const line = (y: number, size: number, text: string) =>
      `<text x="320" y="${y}" font-size="${size}" text-anchor="middle" fill="#475569">${text}</text>`;
    res
      .type('svg')
      .send(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360" width="640" height="360" font-family="system-ui,sans-serif"><rect width="640" height="360" fill="#f1f5f9"/>${line(170, 24, words.ar)}${line(210, 17, words.en)}</svg>`,
      );
  }
  return true;
}
