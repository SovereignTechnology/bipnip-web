import {
  getEventHash,
  matchFilter,
  validateEvent,
  verifyEvent,
  type Event,
  type Filter,
} from 'nostr-tools';

const MAX_VERIFIED_IDS = 20000;
const verifiedIds = new Set<string>();

/**
 * Whether `event` answers `filter` and carries its author's signature. A relay can send anything, so
 * nothing it sends counts before this check.
 *
 * The id is the hash of everything but the signature. Once an id has been verified, a further copy of
 * the event only has to be hashed, which is much cheaper: every order arrives from several relays.
 */
// Drop-when: 2027-03-01 (review: RoboSats may do this itself by then)
const isSignedAnswer = (filter: Filter, event: Event): boolean => {
  if (!validateEvent(event) || !matchFilter(filter, event)) return false;
  if (verifiedIds.has(event.id)) return getEventHash(event) === event.id;
  if (!verifyEvent(event)) return false;

  if (verifiedIds.size >= MAX_VERIFIED_IDS) verifiedIds.clear();
  verifiedIds.add(event.id);
  return true;
};

export default isSignedAnswer;
