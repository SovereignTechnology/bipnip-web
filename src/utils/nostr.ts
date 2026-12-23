import { verifyEvent, type Event } from 'nostr-tools';
import { schnorr } from '@noble/curves/secp256k1.js';
import { type PublicOrder } from '../models';
import { fromUnixTime } from 'date-fns';
import Geohash from 'latlon-geohash';
import thirdParties from '../../static/thirdparties.json';
import currencyDict from '../../static/assets/currencies.json';
import defaultFederation from '../../static/federation.json';
import hashStringToInteger from './stringToInteger';

// Live coordinator list injected by Federation.model after each successful vote.
// Starts from the bundled seed so the module works before any vote completes.
type CoordEntry = { shortAlias: string; nostrHexPubkey: string; federated?: boolean };
let liveCoordinators: CoordEntry[] = Object.values(defaultFederation) as CoordEntry[];

export function setLiveCoordinators(coords: CoordEntry[]): void {
  if (coords.length > 0) liveCoordinators = coords;
}

const eventToPublicOrder = (
  event: Event,
): { dTag: string; publicOrder: PublicOrder | null; network: string } => {
  const publicOrder: PublicOrder = {
    id: 0,
    coordinatorShortAlias: '',
    created_at: new Date(),
    expires_at: new Date(),
    type: 1,
    currency: null,
    amount: '',
    has_range: false,
    min_amount: null,
    max_amount: null,
    payment_method: '',
    is_explicit: false,
    premium: '',
    satoshis: null,
    maker: null,
    escrow_duration: 0,
    bond_size: '',
    latitude: null,
    longitude: null,
    maker_nick: null,
    maker_hash_id: null,
    satoshis_now: null,
    price: null,
  };

  const statusTag = event.tags.find((t) => t[0] === 's') ?? [];
  const dTag = event.tags.find((t) => t[0] === 'd') ?? [];
  const network = event.tags.find((t) => t[0] === 'network') ?? [];
  const platform = event.tags.find((t) => t[0] === 'y') ?? [];
  const dValue = typeof dTag[1] === 'string' ? dTag[1] : '';
  // Use the live coordinator list so voted-in coordinators' orders are not dropped.
  const coordinator = [...liveCoordinators, ...Object.values(thirdParties)].find(
    (coord) => coord.nostrHexPubkey === event.pubkey,
  );
  if (!coordinator || statusTag[1] !== 'pending')
    return { dTag: dValue, publicOrder: null, network: network[1] };

  publicOrder.coordinatorShortAlias = coordinator?.shortAlias;
  publicOrder.federated = coordinator?.federated ?? false;

  event.tags.forEach((tag) => {
    try {
      switch (tag[0]) {
        case 'k':
          publicOrder.type = tag[1] === 'sell' ? 1 : 0;
          break;
        case 'expiration': {
          const expires = /^\d+$/.test(tag[1] ?? '') ? Number(tag[1]) : NaN;
          if (!Number.isFinite(expires)) break;
          publicOrder.expires_at = fromUnixTime(expires);
          const escrow = /^\d+$/.test(tag[2] ?? '') ? parseInt(tag[2], 10) : NaN;
          if (Number.isFinite(escrow)) publicOrder.escrow_duration = escrow;
          break;
        }
        case 'fa':
          if (tag[2]) {
            publicOrder.has_range = true;
            publicOrder.min_amount = tag[1] ?? null;
            publicOrder.max_amount = tag[2] ?? null;
          } else {
            publicOrder.amount = tag[1] ?? '';
          }
          break;
        case 'bond':
          publicOrder.bond_size = tag[1] ?? '';
          break;
        case 'name':
          publicOrder.maker_nick = tag[1] ?? null;
          publicOrder.maker_hash_id = tag[2] ?? null;
          break;
        case 'premium':
          publicOrder.premium = tag[1] ?? '';
          break;
        case 'pm':
          publicOrder.payment_method = tag.slice(1).join(' ');
          break;
        case 'g': {
          if (typeof tag[1] !== 'string' || tag[1].length === 0) break;
          const { lat, lon } = Geohash.decode(tag[1]);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            publicOrder.latitude = lat;
            publicOrder.longitude = lon;
          }
          break;
        }
        case 'f': {
          const currencyNumber = Object.entries(currencyDict).find(
            ([key, value]) => key && value === tag[1],
          );
          publicOrder.currency = currencyNumber?.[0] ? parseInt(currencyNumber[0], 10) : null;
          break;
        }
        case 'source': {
          if (!tag[1]) break;
          if (platform[1] === 'robosats') {
            const orderUrl = tag[1].split('/');
            const last = orderUrl[orderUrl.length - 1] ?? '';
            if (/^\d+$/.test(last)) publicOrder.id = parseInt(last, 10);
          } else {
            publicOrder.id = hashStringToInteger(tag[1] + dValue);
          }
          publicOrder.link = tag[1];
          break;
        }
        default:
          break;
      }
    } catch {
      // A malformed tag is skipped; the rest of the event still parses.
    }
  });

  if (!publicOrder.currency) return { dTag: dValue, publicOrder: null, network: network[1] };
  if (!publicOrder.maker_hash_id)
    publicOrder.maker_hash_id = `${publicOrder.id}${coordinator?.shortAlias}`;

  return { dTag: dValue, publicOrder, network: network[1] };
};

export const verifyCoordinatorToken: (event: Event) => boolean = (event) => {
  if (!event || event.kind !== 31986 || !verifyEvent(event)) return false;
  const d = event.tags.find((t) => t[0] === 'd')?.[1];
  const orderId = d?.split(':')?.[1];
  const signatureHex = event.tags.find((t) => t[0] === 'sig')?.[1];
  const coordinatorPubKeyHex = event.tags.find((t) => t[0] === 'p')?.[1];
  const message = `${event.pubkey}${orderId ?? ''}`;
  const knownCoordinator = [...liveCoordinators, ...Object.values(thirdParties)].some(
    (coord) => coord.nostrHexPubkey === coordinatorPubKeyHex,
  );

  if (signatureHex && coordinatorPubKeyHex && knownCoordinator) {
    try {
      const signature = Uint8Array.from(hexToBytes(signatureHex));
      const coordinatorPubKey = Uint8Array.from(hexToBytes(coordinatorPubKeyHex));
      const hash = new TextEncoder().encode(message);
      return schnorr.verify(signature, hash, coordinatorPubKey);
    } catch {
      return false;
    }
  }
  return false;
};

const hexToBytes: (hex: string) => Uint8Array = (hex) => {
  if (hex.length % 2 !== 0) throw new Error('Hex must have an even lenght');
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
};

export default eventToPublicOrder;
