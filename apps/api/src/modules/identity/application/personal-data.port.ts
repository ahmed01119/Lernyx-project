import type { Tx } from '../../../database/database.service.js';

/** The details an account had until now, for whoever kept a copy of them. */
export interface ErasedPerson {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
}

/**
 * A module that keeps something of a person besides the account itself (M11.2). Called by the
 * worker, in the transaction that erases the account and in the platform's scope: remove names,
 * phones and emails, end what is still open, and leave payments, marks and the activity log.
 */
export interface PersonalDataHolder {
  erase(tx: Tx, person: ErasedPerson): Promise<void>;
}

/** Every one of them (`PersonalDataHolder[]`). A module that starts keeping such data joins it. */
export const PERSONAL_DATA_HOLDERS = Symbol('PERSONAL_DATA_HOLDERS');
