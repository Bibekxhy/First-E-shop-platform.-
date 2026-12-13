/**
 * Step-by-step "how do I fix this" guides for problems the repair agents cannot fix themselves.
 * The owner reads and follows these inside the Operations Center; "send it to Claude" is only ever the last step.
 * (Menu names in Google / AI Studio can differ a little from what is written here: the idea of each step stays the same.)
 */
export interface FixGuide { why: string; todo: string[] }

const GMAIL_APP_PASSWORD_STEPS = [
  'Open your Google Account on a phone or computer: Security, then turn on 2-Step Verification (Google only allows App passwords when it is on).',
  'In Google Account > Security > 2-Step Verification, open "App passwords" (or search "App passwords" in the account page) and create one named "Shop". Google shows 16 letters. A normal Gmail password will NOT work.',
  'In the shop: Owner Hub > ID, Pass & Reset Email. Enter the Gmail and the 16-letter App Password. The shop tests the login with Google and e-mails a 6-digit code to confirm. Never paste the App Password into a chat.'
];

export function fixGuideFor(text: string): FixGuide | null {
  const s = String(text || '').toLowerCase();

  if (/gmail login|smtp_user|smtp_pass|refused our login|535|auth/.test(s) && /gmail|smtp|login|mail/.test(s)) {
    return {
      why: 'Gmail refused the shop\'s sign-in, so the shop cannot send mail (password-reset codes, backups by e-mail, new-device alerts). The usual causes: the App Password was removed or mistyped, 2-Step Verification was turned off, or the Gmail address was changed but the old App Password is still saved.',
      todo: [
        ...GMAIL_APP_PASSWORD_STEPS,
        'If you use server environment settings instead: set SMTP_USER (the Gmail address) and SMTP_PASS (the new App Password), then restart the app. A Gmail connected in the Owner Hub always wins over environment settings, so if you changed environment settings but the Hub still holds an old one, reconnect it in the Hub too.',
        'Press "Fix everything" again. The Email lines should turn green within a minute.'
      ]
    };
  }
  if (/e-mail\(s\) failed|failed to send|mail is not getting/.test(s)) {
    return { why: 'Some e-mails could not be delivered.', todo: ['Check the receiving address in Owner Hub > ID, Pass & Reset Email is correct and has no typo.', 'Look in that Gmail\'s Spam folder.', 'Press "Fix everything": waiting mails are retried automatically with growing pauses.', 'If it keeps failing, reconnect the Gmail with a fresh App Password (see the Gmail login guide above).'] };
  }
  if (/paused to protect the cloud copy|syncing is paused/.test(s)) {
    return { why: 'The cloud copy stopped itself on purpose because this server\'s data looked OLDER than the cloud (for example after a redeploy that wiped the data folder). It is protecting your newer cloud data from being overwritten.', todo: ['Press "Fix everything": it tries a safe add-only merge first (nothing is deleted).', 'If it stays paused: Owner Hub > 3 dots > Data Backup, download a backup FIRST, then restore from the cloud copy (Operations Center > Restore).', 'Do not delete products or customers while it is paused.'] };
  }
  if (/never connected|no cloud copy configured|cloud copy system never/.test(s)) {
    return { why: 'The shop is not connected to its cloud copy, so nothing is being backed up there. A redeploy or a code edit may have removed the connection settings.', todo: ['Hosting Settings > Environment / Secrets: check the Supabase or Firebase settings are still there (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY or FIREBASE_SERVICE_ACCOUNT).', 'Restart the app, wait one minute, then press "Fix everything".', 'Until it is fixed, download a backup by hand: Owner Hub > 3 dots > Data Backup.'] };
  }
  if (/last sync failed/.test(s)) {
    return { why: 'The last copy to the cloud failed. Often a short network problem while the host restarts.', todo: ['Wait 2 minutes and press "Fix everything".', 'If it fails again, check the cloud settings in your hosting environment settings and that the cloud project is not out of quota.'] };
  }
  if (/photos are missing|photo.*missing/.test(s)) {
    return { why: 'Some product photos are missing from this server\'s disk (a redeploy can clear them).', todo: ['Press "Fix everything": missing photos are pulled back from the cloud copy automatically.', 'Any photo that is not in the cloud either must be uploaded again: open that product in the Owner Hub and add the picture.'] };
  }
  if (/test-restore|restore drill.*failed|drill failed/.test(s)) {
    return { why: 'A backup could not be unpacked and checked, so it may not be usable.', todo: ['Press "Fix everything" to make a fresh backup and test it again.', 'If it fails again: Owner Hub > 3 dots > Data Backup, download a backup and keep it safe, then share the exact message shown here with support.'] };
  }
  if (/no backup has been made|backup is .* hours old|backup.*old/.test(s)) {
    return { why: 'The newest backup is too old or missing.', todo: ['Press "Fix everything": it makes a fresh backup right now.', 'If it cannot, check the e-mail setup (backups are also e-mailed) and the cloud copy.'] };
  }
  if (/problem on disk|cannot write|disk write/.test(s)) {
    return { why: 'The server could not write to its data folder, so new orders or products might not be saved.', todo: ['Restart the app (stop and start / redeploy).', 'Right after, place a test order as a customer and check it appears for the owner.', 'Download a backup now: Owner Hub > 3 dots > Data Backup.', 'If it happens again, share this report with your developer: it needs a code-level look.'] };
  }
  if (/memory is \d+% full|memory.*(9\d|100)%/.test(s)) {
    return { why: 'The server is using almost all of its memory.', todo: ['Restart the app: this frees the memory.', 'If it fills up again within a day, share this report with your developer.'] };
  }
  if (/safe mode is on/.test(s)) {
    return { why: 'The app crashed several times in a row, so it paused background jobs (sync, backups, e-mail) to stay up.', todo: ['Press "Fix everything": it clears safe mode when the app has been stable.', 'If it keeps coming back, share this report with your developer: something in the code crashes the server.'] };
  }
  if (/same error happened/.test(s)) {
    return { why: 'The same error keeps repeating, so a repair agent stopped retrying.', todo: ['Read the error text in this report: it names the part that fails.', 'Fix that part first (for example the Gmail login), then press "Fix everything".', 'If you do not understand the error, share this report with support.'] };
  }
  if (/order problem|warnings? in \d+ customers|does not match items|manual-review warning/.test(s)) {
    return { why: 'Some saved customer or order records have mismatched totals, missing fields, or duplicate phone/record details that could not be resolved automatically.', todo: ['Open Operations Center → Database to inspect the flagged customer or order IDs and run "Auto-fix safe issues" first.', 'For duplicate phone warnings across separate customer accounts or orders with missing items, verify the flagged ID manually or download a backup (Owner Hub > 3 dots > Data Backup).'] };
  }
  return null;
}

/** Last-resort steps when no guide matches: still useful before involving anyone else */
export const GENERIC_STEPS = [
  'Press "Fix everything" once more: many problems are short and clear by themselves after a restart.',
  'Restart the app (redeploy from your hosting panel), wait one minute, then press "Fix everything" again.',
  'Make sure a backup exists: Owner Hub > 3 dots > Data Backup.',
  'Only if it is still red: press "Copy report" and send it to support. The report contains no passwords.'
];
