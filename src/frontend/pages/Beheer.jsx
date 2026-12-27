import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import ActiviteitenBeheer from './ActiviteitenBeheer.jsx';
import DienstregelsBeheer from './DienstregelsBeheer.jsx';
import PersonenBeheer from './PersonenBeheer.jsx';
import RuilBeheer from './RuilBeheer.jsx';
import ClubBeheer from './beheer/ClubBeheer.jsx';
import DienstenBeheer from './beheer/DienstenBeheer.jsx';
import MailBeheer from './beheer/MailBeheer.jsx';
import PlanningBeheer from './beheer/PlanningBeheer.jsx';
import TeamsBeheer from './beheer/TeamsBeheer.jsx';

const TABS = [
  { id: 'diensten', label: 'Diensten' },
  { id: 'planning', label: 'Planning' },
  { id: 'ruilen', label: 'Ruilen' },
  { id: 'regels', label: 'Dienstregels' },
  { id: 'activiteiten', label: 'Jaarplanning' },
  { id: 'teams', label: 'Teams' },
  { id: 'mail', label: 'E-mail' },
  { id: 'club', label: 'Club' },
];

export default function Beheer({ mode = 'full', onlyTab = '', hideChrome = false }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const peopleOnly = onlyTab === 'personen' || mode === 'invite';

  let tabs = TABS;
  if (onlyTab && onlyTab !== 'personen') tabs = TABS.filter((t) => t.id === onlyTab);
  if (mode === 'teams') tabs = TABS.filter((t) => t.id === 'teams');

  const tabFromUrl = searchParams.get('tab');
  const initialTab = tabs.some((t) => t.id === tabFromUrl) ? tabFromUrl : tabs[0]?.id || 'diensten';
  const [tab, setTab] = useState(initialTab);

  useEffect(() => {
    if (tabFromUrl && tabs.some((t) => t.id === tabFromUrl)) {
      setTab(tabFromUrl);
    }
  }, [tabFromUrl]);

  const pickTab = (id) => {
    setTab(id);
    const next = new URLSearchParams(searchParams);
    next.set('tab', id);
    setSearchParams(next, { replace: true });
  };

  if (peopleOnly) {
    return (
      <div className="space-y-4">
        <PersonenBeheer />
      </div>
    );
  }

  const showTabs = tabs.length > 1 && !hideChrome;

  return (
    <div className="space-y-4">
      {showTabs ? (
        <div className="flex flex-wrap gap-2 border-b border-vvl-border pb-3">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => pickTab(t.id)}
              className={`min-h-11 rounded-full px-4 py-2 text-xs font-bold uppercase ${
                tab === t.id ? 'bg-vvl-primary text-white' : 'bg-white border border-vvl-primary'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      ) : null}

      {tab === 'diensten' ? <DienstenBeheer /> : null}
      {tab === 'planning' ? <PlanningBeheer /> : null}
      {tab === 'ruilen' ? <RuilBeheer /> : null}
      {tab === 'regels' ? <DienstregelsBeheer /> : null}
      {tab === 'activiteiten' ? <ActiviteitenBeheer /> : null}
      {tab === 'teams' ? <TeamsBeheer /> : null}
      {tab === 'mail' ? <MailBeheer /> : null}
      {tab === 'club' ? <ClubBeheer /> : null}
    </div>
  );
}
