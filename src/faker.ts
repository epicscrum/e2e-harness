/**
 * 🇿🇦 DETERMINISTIC SOUTH AFRICAN FAKER (EPIC-E2E-PERF-005, Subtask A)
 * -----------------------------------------------------------------------------
 * packages/epicscrum-e2e-harness/src/faker.ts
 *
 * Wraps `fakerEN_ZA` so the sandbox seeder and E2E specs get realistic, but
 * REPRODUCIBLE, South African client data: the same seed key always yields the
 * same names, addresses and VAT numbers.
 *
 * 🛡️ DEV-ONLY: `@faker-js/faker` is a devDependency. Never import this file
 * from `src/app/**` or any production runtime code.
 */
import { Faker, en_ZA, en } from "@faker-js/faker";

/** Cent-exact rand amount (two decimals), e.g. `1234.5` -> `1234.50`. */
export function toCents(rand: number): number {
  return Math.round(rand * 100);
}

export interface FakeZaClient {
  readonly clientName: string;
  readonly contactPerson: string;
  /** Always on the reserved `example.test` domain: never a deliverable mailbox. */
  readonly email: string;
  readonly phone: string;
  readonly addressStreet: string;
  readonly addressCity: string;
  readonly addressPostalCode: string;
  /** ZA VAT numbers are 10 digits starting with 4. */
  readonly vatNumber: string;
}

export interface FakeZaItem {
  readonly description: string;
  readonly quantity: number;
  /** Unit price in cents (cent-exact; format with `formatZAR()` for display). */
  readonly unitPriceCents: number;
}

export interface DeterministicFaker {
  readonly seedKey: string;
  client(): FakeZaClient;
  clients(count: number): FakeZaClient[];
  item(): FakeZaItem;
  items(count: number): FakeZaItem[];
}

/** FNV-1a 32-bit: stable string -> numeric seed. */
export function hashSeedKey(seedKey: string | number): number {
  const text = String(seedKey);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** `fakerEN_ZA` equivalent (en_ZA locale falling back to en), freshly seeded. */
export function createDeterministicFaker(
  seedKey: string | number
): DeterministicFaker {
  const faker = new Faker({ locale: [en_ZA, en] });
  faker.seed(hashSeedKey(seedKey));

  const client = (): FakeZaClient => {
    const person = `${faker.person.firstName()} ${faker.person.lastName()}`;
    const company = `${faker.company.name()} (Pty) Ltd`;
    return {
      clientName: company,
      contactPerson: person,
      email: faker.internet
        .email({ provider: "example.test" })
        .toLowerCase(),
      phone: `+27 ${faker.string.numeric(2)} ${faker.string.numeric(3)} ${faker.string.numeric(4)}`,
      addressStreet: faker.location.streetAddress(),
      addressCity: faker.location.city(),
      addressPostalCode: faker.string.numeric(4),
      vatNumber: `4${faker.string.numeric(9)}`,
    };
  };

  const item = (): FakeZaItem => ({
    description: faker.commerce.productName(),
    quantity: faker.number.int({ min: 1, max: 10 }),
    unitPriceCents: toCents(
      faker.number.float({ min: 50, max: 5000, fractionDigits: 2 })
    ),
  });

  return {
    seedKey: String(seedKey),
    client,
    clients: (count) => Array.from({ length: count }, client),
    item,
    items: (count) => Array.from({ length: count }, item),
  };
}
