/** A web address as the app writes it: small letters, with no https:// and no full stop after it. */
const ADDRESS = /(?<![\w@/.-])((?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[\w-]+)*)(?![\w@-])/g;

/**
 * Text of the app in which each web address, such as `example.org/keys`, is a link. It opens in a
 * new tab, so what is typed in a form stays. Names such as Crypto.com have a capital and stay text.
 */
export function LinkedText({ children }: { children: string }) {
  // Splitting on a group keeps what it matched, at the odd places.
  return children.split(ADDRESS).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <a key={i} href={`https://${part}`} target="_blank" rel="noreferrer">
        {part}
      </a>
    ),
  );
}
