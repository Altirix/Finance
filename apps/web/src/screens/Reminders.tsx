import { ALLOWANCE_CURRENCY, lifetimeBonus, type Reminder } from '@finance/core';
import { useQuery } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import { remindersQuery } from '../api/queries';
import { List, Row } from '../components/Card';
import { dayText, today } from '../components/dates';
import { CalendarIcon, GaugeIcon, LinkIcon, ReceiptIcon, UploadIcon } from '../components/icons';
import { LongRows } from '../components/LongRows';
import { formatAmount } from '../components/money';

const SHOWN = 3;

/** What needs doing soon, each row leading to where it is done. Nothing when there is none. */
export function Reminders() {
  const { data = [] } = useQuery(remindersQuery);
  if (data.length === 0) return null;
  return (
    <List id="reminders" title="Reminders">
      <LongRows items={data} limit={SHOWN}>
        {(reminder) => {
          const row = rowOf(reminder);
          return (
            <Row
              key={`${row.to}-${row.label}`}
              {...row}
              sub={'date' in reminder ? `${dayText(reminder.date)} · ${row.sub}` : row.sub}
            />
          );
        }}
      </LongRows>
    </List>
  );
}

function rowOf(
  reminder: Reminder,
): Pick<ComponentProps<typeof Row>, 'to' | 'Icon'> & { label: string; sub: string } {
  const pounds = (amount: number) => formatAmount(amount, ALLOWANCE_CURRENCY);
  switch (reminder.kind) {
    case 'connection_stopped':
      return {
        to: `/more/connections/${reminder.connectionId}`,
        Icon: LinkIcon,
        label: `${reminder.name} has stopped updating`,
        sub: 'See what it needs',
      };
    case 'sign_in_ending':
      return {
        to: `/more/connections/${reminder.connectionId}`,
        Icon: LinkIcon,
        label: `Sign in to ${reminder.name} again`,
        sub: 'It stops updating then',
      };
    case 'bill_short':
      return {
        to: '/more/bills',
        Icon: ReceiptIcon,
        label: `${reminder.account} will not cover ${reminder.bill}`,
        sub: `${formatAmount(reminder.short, reminder.currency)} too little`,
      };
    case 'saver_ending':
      return {
        to: '/more/savers',
        Icon: CalendarIcon,
        label: `${reminder.name} ${reminder.date < today() ? 'has ended' : 'ends'}`,
        sub: 'Decide where the money goes next',
      };
    case 'history_missing':
      return {
        to: `/accounts/${reminder.accountId}/import`,
        Icon: UploadIcon,
        label: `${reminder.account} has missing history`,
        sub: 'Add files to fill it in',
      };
    case 'isa_left':
      return {
        to: '/tax',
        Icon: GaugeIcon,
        label: `${pounds(reminder.left)} of ISA allowance left`,
        sub: 'Pay it in by then',
      };
    case 'lifetime_isa_left':
      return {
        to: '/tax',
        Icon: GaugeIcon,
        label: `${pounds(reminder.left)} of Lifetime ISA allowance left`,
        sub: `Worth a bonus of ${pounds(lifetimeBonus(reminder.left))}`,
      };
  }
}
