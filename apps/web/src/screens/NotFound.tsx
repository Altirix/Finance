import { Link } from '../app/router';
import { StatusPage } from '../components/StatusPage';

export function NotFound() {
  return (
    <StatusPage
      mark={{ code: '404' }}
      title="There is no page here"
      text="The link may be old, or the account was deleted."
      action={
        <Link to="/accounts" className="button">
          Go to your accounts
        </Link>
      }
    />
  );
}
