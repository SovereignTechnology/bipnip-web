import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools';
import { schnorr } from '@noble/curves/secp256k1.js';
import eventToPublicOrder, { setLiveCoordinators, verifyCoordinatorToken } from '../nostr';

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

describe('eventToPublicOrder hostile tags', () => {
  it('skips bad g/expiration/source/pm tags and does not mutate the event', () => {
    const coord = '74001620297035daa61475c069f90b6950087fea0d0134b795fac758c34e7191';
    const tags = [
      ['d', '42'],
      ['s', 'pending'],
      ['network', 'mainnet'],
      ['y', 'robosats'],
      ['f', 'USD'],
      ['pm', 'SEPA', 'Instant'],
      ['g', ''],
      ['expiration', 'not-a-number', 'nope'],
      ['source', 'orders/not-a-number'],
    ];
    const event = {
      id: '00'.repeat(32),
      pubkey: coord,
      kind: 38383,
      created_at: 1_700_000_000,
      content: '',
      sig: '00'.repeat(64),
      tags,
    } as unknown as Event;

    const result = eventToPublicOrder(event);

    expect(result.publicOrder).not.toBeNull();
    expect(result.publicOrder?.payment_method).toBe('SEPA Instant');
    expect(tags[5]).toEqual(['pm', 'SEPA', 'Instant']);
    expect(result.publicOrder?.latitude).toBeNull();
    expect(Number.isNaN(result.publicOrder?.expires_at.getTime())).toBe(false);
    expect(result.publicOrder?.id).toBe(0);
  });
});

describe('verifyCoordinatorToken', () => {
  const coordinatorSecret = generateSecretKey();
  const coordinatorPubkey = getPublicKey(coordinatorSecret);

  beforeAll(() => {
    setLiveCoordinators([{ shortAlias: 'test', nostrHexPubkey: coordinatorPubkey }]);
  });

  function rating(
    robotSecret: Uint8Array,
    pTag: string,
    tokenSecret: Uint8Array,
    orderId = '42',
  ): Event {
    const robotPubkey = getPublicKey(robotSecret);
    const message = new TextEncoder().encode(`${robotPubkey}${orderId}`);
    const sig = bytesToHex(schnorr.sign(message, tokenSecret));
    return finalizeEvent(
      {
        kind: 31986,
        created_at: Math.floor(Date.now() / 1000),
        content: '',
        tags: [
          ['d', `test:${orderId}`],
          ['p', pTag],
          ['sig', sig],
          ['rating', '5'],
        ],
      },
      robotSecret,
    );
  }

  it('accepts a signed kind-31986 whose p tag is a live coordinator', () => {
    const robotSecret = generateSecretKey();
    expect(verifyCoordinatorToken(rating(robotSecret, coordinatorPubkey, coordinatorSecret))).toBe(
      true,
    );
  });

  it('rejects a self-signed rating whose p tag is not a known coordinator', () => {
    const attackerSecret = generateSecretKey();
    const attackerPubkey = getPublicKey(attackerSecret);
    expect(verifyCoordinatorToken(rating(attackerSecret, attackerPubkey, attackerSecret))).toBe(
      false,
    );
  });

  it('rejects an event whose Nostr signature does not verify', () => {
    const robotSecret = generateSecretKey();
    const good = rating(robotSecret, coordinatorPubkey, coordinatorSecret);
    const tampered = JSON.parse(JSON.stringify(good)) as Event;
    tampered.sig = '00'.repeat(64);
    expect(verifyCoordinatorToken(tampered)).toBe(false);
  });
});
