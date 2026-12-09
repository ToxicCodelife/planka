/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Icon } from 'semantic-ui-react';

import selectors from '../../../../selectors';
import entryActions from '../../../../entry-actions';
import { BoardMembershipRoles, ListTypes } from '../../../../constants/Enums';
import { PLAYER_COUNT_CATEGORIES, hasPlayerCounts } from '../../../../utils/player-counts';

import styles from './PlayerCounts.module.scss';

const toDraft = (playerCounts) =>
  PLAYER_COUNT_CATEGORIES.reduce((result, { key }) => {
    const entry = (playerCounts && playerCounts[key]) || {};

    return {
      ...result,
      [key]: {
        min: entry.min ? String(entry.min) : '',
        max: entry.max ? String(entry.max) : '',
      },
    };
  }, {});

const parseCount = (text) => {
  const value = parseInt(text, 10);
  return Number.isInteger(value) && value >= 1 && value <= 999 ? value : null;
};

const PlayerCounts = React.memo(() => {
  const card = useSelector(selectors.selectCurrentCard);
  const list = useSelector((state) => selectors.selectListById(state, card.listId));

  const canEdit = useSelector((state) => {
    const boardMembership = selectors.selectCurrentUserMembershipForCurrentBoard(state);
    return !!boardMembership && boardMembership.role === BoardMembershipRoles.EDITOR;
  });

  const dispatch = useDispatch();
  const [draft, setDraft] = useState(() => toDraft(card.playerCounts));

  // Re-sync when the saved value changes (another user, auto-fill, our own save).
  const savedKey = JSON.stringify(card.playerCounts || null);

  useEffect(() => {
    setDraft(toDraft(card.playerCounts));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const isLocked = list && (list.type === ListTypes.ARCHIVE || list.type === ListTypes.TRASH);
  const isEditable = canEdit && !isLocked;

  const handleChange = useCallback((key, field, value) => {
    setDraft((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: value.replace(/[^0-9]/g, '').slice(0, 3) },
    }));
  }, []);

  const save = useCallback(
    (key) => {
      const min = parseCount(draft[key].min);
      const max = parseCount(draft[key].max);

      // Min above max makes no sense: put the saved numbers back.
      if (min !== null && max !== null && min > max) {
        setDraft(toDraft(card.playerCounts));
        return;
      }

      const previous = (card.playerCounts && card.playerCounts[key]) || {};

      if ((previous.min || null) === min && (previous.max || null) === max) {
        return;
      }

      // "manual" tells the automatic fill never to overwrite what a person typed
      // (including clearing a row on purpose).
      const entry = { manual: true };
      if (min !== null) entry.min = min;
      if (max !== null) entry.max = max;

      dispatch(
        entryActions.updateCurrentCard({
          playerCounts: { ...(card.playerCounts || {}), [key]: entry },
        }),
      );
    },
    [card.playerCounts, draft, dispatch],
  );

  const handleKeyDown = useCallback((event) => {
    if (event.key === 'Enter') {
      event.target.blur();
    }
  }, []);

  if (!isEditable && !hasPlayerCounts(card.playerCounts)) {
    return null;
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.inner}>
        <Icon name="users" className={styles.icon} />
        <div className={styles.header}>Players</div>
        <div className={styles.hint}>Fewest and most players that can play together</div>
        <div className={styles.grid}>
          <span />
          <span className={styles.columnTitle}>Min</span>
          <span className={styles.columnTitle}>Max</span>
          {PLAYER_COUNT_CATEGORIES.map(({ key, label }) => (
            <React.Fragment key={key}>
              <span className={styles.rowLabel}>
                {label}
                {card.playerCounts && card.playerCounts[key] && card.playerCounts[key].manual && (
                  <Icon
                    name="pencil"
                    size="small"
                    className={styles.manualIcon}
                    title="Set by hand"
                  />
                )}
              </span>
              {['min', 'max'].map((field) => (
                <input
                  key={field}
                  type="text"
                  inputMode="numeric"
                  className={styles.input}
                  value={draft[key][field]}
                  placeholder="–"
                  disabled={!isEditable}
                  aria-label={`${label} ${field}`}
                  onChange={(event) => handleChange(key, field, event.target.value)}
                  onBlur={() => save(key)}
                  onKeyDown={handleKeyDown}
                />
              ))}
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
});

export default PlayerCounts;
