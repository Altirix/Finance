import type { AccountPrices, PriceListing } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, problemText } from '../api/client';
import { accountsChanged, pricesQuery } from '../api/queries';
import { useParams } from '../app/router';
import { ButtonRow, Card, Rows } from '../components/Card';
import { dayText } from '../components/dates';
import { EmptyState } from '../components/EmptyState';
import { FieldRow } from '../components/FieldRow';
import { ChartIcon } from '../components/icons';
import { Loaded } from '../components/Loaded';
import { currencySymbol } from '../components/money';
import { FieldError, Notice } from '../components/Notice';
import { SaveRow } from '../components/SaveRow';
import { Screen } from '../components/Screen';
import { Sheet } from '../components/Sheet';
import { useToast } from '../components/Toast';
import { useTask } from '../components/useTask';

type Item = AccountPrices['items'][number];

/** Where the daily price of each holding from files comes from. */
export function Prices() {
  const { accountId = '' } = useParams<'accountId'>();
  const prices = useQuery(pricesQuery(accountId));
  const toast = useToast();
  return (
    <Screen title="Prices" backTo={`/accounts/${accountId}`} toast={toast}>
      <Loaded query={prices}>{(data) => <PricesView {...data} notify={toast.show} />}</Loaded>
    </Screen>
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
            <ButtonRow
              key={item.instrumentId}
              label={item.name}
              sub={statusOf(item)}
              value={
                item.latest === null
                  ? 'None'
                  : `${currencySymbol(item.latest.currency)} ${item.latest.price}`
              }
              disabled={!ready}
              onClick={() => setOpen(item)}
            />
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
  const [query, setQuery] = useState(item.name);
  const [found, setFound] = useState<PriceListing[] | null>(null);
  const [same, setSame] = useState<{ instrumentId: string; name: string } | null>(null);
  const task = useTask(problemText);

  const choose = (listing: PriceListing) =>
    task.run(async () => {
      const answer = await api.chooseListing(item.instrumentId, listing);
      await accountsChanged();
      if (answer.same === null) onDone('Price source saved.');
      else setSame(answer.same);
    });

  return (
    <Sheet
      title={same === null ? 'Find the price' : 'The same fund?'}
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
          <SaveRow form={task} busyText="Working">
            Search
          </SaveRow>
          {found === null ? null : found.length === 0 ? (
            <Notice role="status">Nothing found. An ISIN from a factsheet works best.</Notice>
          ) : (
            <Card id="results" title="Results">
              <Rows>
                {found.map((listing) => (
                  <ButtonRow
                    key={`${listing.code} ${listing.currency}`}
                    label={listing.name}
                    sub={listing.isin === null ? listing.code : `${listing.code} · ${listing.isin}`}
                    value={listing.currency === 'GBX' ? 'Pence' : listing.currency}
                    disabled={task.busy}
                    onClick={() => choose(listing)}
                  />
                ))}
              </Rows>
            </Card>
          )}
        </form>
      )}
    </Sheet>
  );
}
