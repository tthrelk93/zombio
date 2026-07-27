const DATE_OF_BIRTH_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface AdultEligibilityAttestation {
  readonly attestedAt: string;
  readonly isAdult: true;
  readonly policyVersion: string;
}

export function attestAdultEligibility(
  dateOfBirth: string,
  confirmsAdult: boolean,
  now = new Date(),
): AdultEligibilityAttestation {
  const match = DATE_OF_BIRTH_PATTERN.exec(dateOfBirth.trim());
  if (!match) {
    throw new Error('Enter your date of birth as YYYY-MM-DD.');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const birthDate = new Date(Date.UTC(year, month - 1, day));
  if (
    birthDate.getUTCFullYear() !== year ||
    birthDate.getUTCMonth() !== month - 1 ||
    birthDate.getUTCDate() !== day ||
    birthDate.getTime() > now.getTime()
  ) {
    throw new Error('Enter a valid date of birth.');
  }

  let age = now.getUTCFullYear() - year;
  const birthdayHasPassed =
    now.getUTCMonth() > month - 1 || (now.getUTCMonth() === month - 1 && now.getUTCDate() >= day);
  if (!birthdayHasPassed) {
    age -= 1;
  }
  if (age < 18 || !confirmsAdult) {
    throw new Error('You must be at least 18 and attest that you meet the age requirement.');
  }

  return {
    attestedAt: now.toISOString(),
    isAdult: true,
    policyVersion: '2026-01',
  };
}
