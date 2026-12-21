import type { StoredFile } from '../../content/application/media-storage.port.js';
import type { PaymentRow } from '../infrastructure/payment.repository.js';

/** How long the address of a receipt's picture works. */
export const RECEIPT_URL_SECONDS = 15 * 60;

/** A receipt's picture in the private media storage. */
export function receiptFile(payment: Pick<PaymentRow, 'imageRef' | 'imageBytes'>): StoredFile {
  return {
    ref: payment.imageRef,
    sizeBytes: payment.imageBytes,
    contentType: 'image/jpeg',
    fileName: 'receipt.jpg',
  };
}
