import { registerPlugin } from '@capacitor/core';
import type { PhoneScreen } from '../core/native/native-app';

/** The app's own code: PhoneScreenPlugin.java and PhoneScreenPlugin.swift in apps/mobile. */
const Phone = registerPlugin<{ set(ask: PhoneScreen): Promise<void> }>('PhoneScreen');

export const setPhoneScreen = (ask: PhoneScreen): Promise<void> => Phone.set(ask);
