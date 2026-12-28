import {
  getEventHash,
  matchFilter,
  validateEvent,
  verifyEvent,
  type Event,
  type Filter,
} from 'nostr-tools';

const MAX_VERIFIED = 20000;
/** Event id to the signature that was verified for it. */
const verified = new Map<string, string>();

/**
 * Whether `event` answers `filter` and carries its author's signature. A relay can send anything, so
 * nothing it sends counts before this check.
 *
 * The id is the hash of everything but the signature. Once a signature has been verified for an id, a
 * further copy of the event only has to be hashed, which is much cheaper: every order arrives from
 * several relays.
 */
// Drop-when: 2027-03-01 (review: RoboSats may do this itself by then)
const isSignedAnswer = (filter: Filter, event: Event): boolean => {
  if (!validateEvent(event) || !matchFilter(filter, event)) return false;
  if (verified.has(event.id) && verified.get(event.id) === event.sig) {
    return getEventHash(event) === event.id;
  }
  if (!verifyEvent(event)) return false;

  if (verified.size >= MAX_VERIFIED) verified.clear();
  verified.set(event.id, event.sig);
  return true;
};

export default isSignedAnswer;
