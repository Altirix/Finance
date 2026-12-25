import { summarizeFees, type AccountCost, type FeesAnswer, type FundCost } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { feesQuery } from '../api/queries';
import { About } from '../components/About';
import { AmountHero, Money } from '../components/AmountHero';
import { Beside } from '../components/Beside';
import { Card, Row, Rows } from '../components/Card';
import { Loaded } from '../components/Loaded';
import { formatShare } from '../components/money';
import { Notice } from '../components/Notice';
import { RowSheet } from '../components/RowSheet';
import { Screen } from '../components/Screen';
import { OtherCurrency, pounds } from '../components/TaxParts';
import { useEditing } from '../components/useEditing';
import { listNames } from '../components/words';
import { AccountFeeSheet, FundChargeSheet } from './FeeForms';
import { NoAccounts } from './NoAccounts';

type Editing = { account: FeesAnswer['accounts'][number] } | { fund: FundCost };

/** What platforms, pensions and funds cost in a year. */
export function Fees() {
  const answer = useQuery(feesQuery);
  const { editing, edit, toast, sheet } = useEditing<Editing>();
  return (
    <Screen title="Fees" backTo="/more" toast={toast}>
      <Loaded query={answer}>
        {({ accounts }) => (
          <>
            <FeesView accounts={accounts} onEdit={edit} />
            {editing === null ? null : 'fund' in editing ? (
              <FundChargeSheet fund={editing.fund} {...sheet} />
            ) : (
              <AccountFeeSheet account={editing.account} {...sheet} />
            )}
          </>
        )}
      </Loaded>
    </Screen>
  );
}

function FeesView({ accounts, onEdit }: FeesAnswer & { onEdit: (what: Editing) => void }) {
  const fees = useMemo(() => summarizeFees(accounts), [accounts]);
  if (accounts.length === 0) return <NoAccounts />;
  const { total, value } = fees;
  const free = fees.accounts.filter((a) => a.platform === 0);
  const withFee = fees.accounts.filter((a) => a.platform !== 0);
  const unknown = [
    ...fees.accounts.filter((a) => a.platform === null),
    ...fees.funds.filter((f) => f.charge === null),
  ].map((one) => one.name);
  const editAccount = (id: string) => {
    const account = accounts.find((a) => a.id === id);
    if (account !== undefined) onEdit({ account });
  };
  return (
    <div className="stack">
      <AmountHero
        label={unknown.length === 0 ? 'Cost a year' : 'Cost a year, so far'}
        sub={value === 0 ? undefined : `${formatShare(total / value)} of ${pounds(value)}`}
      >
        <Money text={pounds(total)} />
      </AmountHero>
      <Notice tone="warning">
        {unknown.length > 0 &&
          `Not counted yet: ${listNames(unknown)}. Open ${unknown.length === 1 ? 'it' : 'each one'} below and type in what it charges.`}
      </Notice>
      <OtherCurrency count={fees.notCounted}>but they can have fees too</OtherCurrency>
      <Card id="platform-fees" title="Platforms and pensions" count={pounds(fees.platform)}>
        <Rows>
          {withFee.map((account) => (
            <Row
              key={account.id}
              label={account.name}
              sub={platformText(account)}
              value={account.platform === null ? 'Add' : pounds(account.platform)}
              onClick={() => editAccount(account.id)}
            />
          ))}
          {free.length === 0 ? null : (
            <RowSheet label="No yearly fee" sub={listNames(free.map((a) => a.name))}>
              {(close) => (
                <Card id="free-accounts" title="Nothing to pay in a year">
                  <Rows>
                    {free.map(({ id, name }) => (
                      <Row
                        key={id}
                        label={name}
                        value="Change"
                        onClick={() => {
                          close();
                          editAccount(id);
                        }}
                      />
                    ))}
                  </Rows>
                </Card>
              )}
            </RowSheet>
          )}
        </Rows>
      </Card>
      {fees.funds.length === 0 ? null : (
        <Card id="fund-charges" title="Funds" count={pounds(fees.fundCharges)}>
          <Rows>
            {fees.funds.map((fund) => (
              <Row
                key={fund.instrumentId}
                label={fund.name}
                sub={
                  fund.charge === null
                    ? `Charge not known, ${pounds(fund.value)} held`
                    : `${fund.charge}% of ${pounds(fund.value)}`
                }
                value={fund.cost === null ? 'Add' : pounds(fund.cost)}
                onClick={() => onEdit({ fund })}
              />
            ))}
          </Rows>
        </Card>
      )}
      {fees.charged === 0 && fees.dealing === 0 ? null : (
        <Beside>
          <Card id="fees-paid" title="Taken in the last 12 months">
            <Rows>
              <Row
                label="From your accounts"
                sub="Fees that your providers list"
                value={pounds(fees.charged)}
              />
              <Row
                label="On orders"
                sub="Dealing fees and stamp duty"
                value={pounds(fees.dealing)}
              />
            </Rows>
          </Card>
        </Beside>
      )}
      <About>
        <p>
          An estimate at today&apos;s values. Funds take their charge inside the fund, so you never
          see a payment. This leaves out bank accounts and cash ISAs, currency conversion, and what
          funds pay to buy and sell. Your forecast takes these fees off its growth.
        </p>
      </About>
    </div>
  );
}

function platformText({ platform, source, value }: AccountCost): string {
  if (platform === null) return 'Fee not known';
  const share = `${formatShare(platform / value)} a year`;
  return source === 'typed' ? `${share}, as you typed it` : `${share}, the published fee`;
}
