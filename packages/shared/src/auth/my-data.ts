import { closeAccountRequestSchema } from './closure.js';

/** "Download my data" (M12.5) asks for the password, as closing the account does. */
export const myDataRequestSchema = closeAccountRequestSchema;

/** Where the file is, for a few minutes. */
export interface MyDataLink {
  url: string;
  expiresAt: string;
}
