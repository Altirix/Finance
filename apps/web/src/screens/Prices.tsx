import type { AccountPrices, PriceListing } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, pricesQuery } from '../api/queries';
import { useParams } from '../app/router';
import { BottomSheet } from '../components/BottomSheet';
import { Card, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { FieldRow } from '../components/FieldRow';
import { ChartIcon } from '../components/icons';
import { currencySymbol } from '../components/money';
import { FieldError, Notice } from '../components/Notice';
import { useTitleId } from '../components/HeaderSlot';
import { PageHeader } from '../components/PageHeader';
import { Toast, useToast } from '../components/Toast';
import { useModal } from '../components/useModal';
import { useTask } from '../components/useTask';
import { LoadProblem, Skeleton } from './parts';
import '../styles/details-card.css';

type Item = AccountPrices['items'][number];

/** Where the daily price of each holding from files comes from. */
export function Prices() {
  const titleId = useTitleId();
  const { accountId = '' } = useParams<'accountId'>();
  const prices = useQuery(pricesQuery(accountId));
  const toast = useToast();
  return (
    <section aria-labelledby={titleId}>
      <PageHeader title="Prices" backTo={`/accounts/${accountId}`} />
      {prices.data !== undefined ? (
        <PricesView {...prices.data} notify={toast.show} />
      ) : prices.isError ? (
        <LoadProblem error={prices.error} onRetry={() => void prices.refetch()} />
      ) : (
        <Skeleton />
      )}
      <Toast message={toast.message} onDone={toast.clear} />
    </section>
  );
}

const statusOf = (item: Item) => {
  if (item.latest !== null) return `${item.listing ?? 'Stored'} · ${dayText(item.latest.date)}`;
  return item.listing === null
    ? 'Choose where the price comes from'
    : `${item.listing} · No price yet`;
};

function PricesView({ ready, items, notify }: AccountPrices & { notify: (m: string) => void }) {
  const [open, setOpen] = useState<Item | null>(null);
  if (items.length === 0) {
    return (
      <EmptyState
        icon={<ChartIcon />}
        title="No holdings yet"
        text="Import files first. The prices of what they hold show here."
      />
    );
  }
  return (
    <div className="stack">
      {ready ? null : (
        <Notice tone="warning">
          The server has no key for prices. Add EODHD_API_KEY to its settings; the README says how.
        </Notice>
      )}
      <Card id="price-list" title="Holdings">
        <Rows>
          {items.map((item) => (
            <li key={item.instrumentId}>
              <button
                type="button"
                className="split-line link-row value-row"
                disabled={!ready}
                onClick={() => setOpen(item)}
              >
                <span className="split-line__who">
                  <span className="split-line__name">{item.name}</span>
                  <span className="split-line__sub">{statusOf(item)}</span>
                </span>
                <span className="text-amount">
                  {item.latest === null
                    ? 'None'
                    : `${currencySymbol(item.latest.currency)} ${item.latest.price}`}
                </span>
              </button>
            </li>
          ))}
        </Rows>
      </Card>
      {open === null ? null : (
        <ListingSheet
          item={open}
          onClose={() => setOpen(null)}
          onDone={(message) => {
            setOpen(null);
            notify(message);
          }}
        />
      )}
    </div>
  );
}

interface ListingSheetProps {
  item: Item;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Finds an instrument at the price service, and offers to join two names of one fund. */
function ListingSheet({ item, onClose, onDone }: ListingSheetProps) {
  const titleId = useId();
  const [query, setQuery] = useState(item.name);
  const [found, setFound] = useState<PriceListing[] | null>(null);
  const [same, setSame] = useState<{ instrumentId: string; name: string } | null>(null);
  const task = useTask(problemText);
  const modal = useModal(onClose, task.busy);

  const choose = (listing: PriceListing) =>
    task.run(async () => {
      const answer = await api.chooseListing(item.instrumentId, listing);
      await accountsChanged();
      if (answer.same === null) onDone('Price source saved.');
      else setSame(answer.same);
    });

  return (
    <BottomSheet
      modal={modal}
      titleId={titleId}
      title={same === null ? 'Find the price' : 'The same fund?'}
      closeLabel="Close"
      busy={task.busy}
      onClose={onClose}
    >
      {same !== null ? (
        <div className="stack">
          <p>
            {item.name} and {same.name} have the same ISIN, so they look like one fund under two
            names. Joining them makes one holding of both. This cannot be undone.
          </p>
          <FieldError>{task.problem}</FieldError>
          <button
            type="button"
            className="button button--block"
            disabled={task.busy}
            onClick={() =>
              task.run(async () => {
                await api.joinInstruments(item.instrumentId, same.instrumentId);
                await accountsChanged();
                onDone('Joined into one holding.');
              })
            }
          >
            {task.busy ? 'Joining' : 'Join them'}
          </button>
          <button
            type="button"
            className="button button--block button--secondary"
            disabled={task.busy}
            onClick={() => onDone('Price source saved.')}
          >
            Keep them apart
          </button>
        </div>
      ) : (
        <form
          noValidate
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const text = query.trim();
            if (text.length < 2) task.fail('Enter a name, a ticker or an ISIN.');
            else task.run(async () => setFound(await api.searchListings(text)));
          }}
        >
          <Card id="find" title={item.name}>
            <Rows>
              <FieldRow
                id="listing-query"
                name="listing-query"
                label="Search"
                placeholder="Name, ticker or ISIN"
                autoComplete="off"
                maxLength={100}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </Rows>
          </Card>
          <FieldError>{task.problem}</FieldError>
          <button type="submit" className="button button--block" disabled={task.busy}>
            {task.busy ? 'Working' : 'Search'}
          </button>
          {found === null ? null : found.length === 0 ? (
            <Notice role="status">Nothing found. An ISIN from a factsheet works best.</Notice>
          ) : (
            <Card id="results" title="Results">
              <Rows>
                {found.map((listing) => (
                  <li key={`${listing.code} ${listing.currency}`}>
                    <button
                      type="button"
                      className="split-line link-row value-row"
                      disabled={task.busy}
                      onClick={() => choose(listing)}
                    >
                      <span className="split-line__who">
                        <span className="split-line__name">{listing.name}</span>
                        <span className="split-line__sub">
                          {listing.code}
                          {listing.isin === null ? '' : ` · ${listing.isin}`}
                        </span>
                      </span>
                      <span className="text-amount">
                        {listing.currency === 'GBX' ? 'Pence' : listing.currency}
                      </span>
                    </button>
                  </li>
                ))}
              </Rows>
            </Card>
          )}
        </form>
      )}
    </BottomSheet>
  );
}
