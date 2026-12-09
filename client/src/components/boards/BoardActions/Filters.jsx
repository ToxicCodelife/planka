/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

import debounce from 'lodash/debounce';
import React, { useCallback, useMemo, useState } from 'react';
import classNames from 'classnames';
import { useDispatch, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import { Icon } from 'semantic-ui-react';
import { useDidUpdate } from '../../../lib/hooks';
import { usePopup } from '../../../lib/popup';
import { Input } from '../../../lib/custom-ui';

import selectors from '../../../selectors';
import entryActions from '../../../entry-actions';
import { useNestedRef } from '../../../hooks';
import {
  FilterModes,
  ListSortFieldNames,
  PlayerCategoryModes,
  SortOrders,
} from '../../../constants/Enums';
import UserAvatar from '../../users/UserAvatar';
import BoardMembershipsStep from '../../board-memberships/BoardMembershipsStep';
import LabelChip from '../../labels/LabelChip';
import LabelsStep from '../../labels/LabelsStep';

import styles from './Filters.module.scss';

const FILTER_MODE_ORDER = [FilterModes.ANY, FilterModes.AND, FilterModes.ONLY];

const FILTER_MODE_ICON = {
  [FilterModes.ANY]: 'circle outline',
  [FilterModes.AND]: 'add circle',
  [FilterModes.ONLY]: 'dot circle outline',
};

const PLAYER_CATEGORY_ORDER = [
  PlayerCategoryModes.OFF,
  PlayerCategoryModes.ANY,
  PlayerCategoryModes.STORY,
  PlayerCategoryModes.COMP,
  PlayerCategoryModes.OTHER,
];

const PLAYER_CATEGORY_LABEL = {
  [PlayerCategoryModes.OFF]: 'OFF',
  [PlayerCategoryModes.ANY]: 'ANY',
  [PlayerCategoryModes.STORY]: 'STORY',
  [PlayerCategoryModes.COMP]: 'COMP',
  [PlayerCategoryModes.OTHER]: 'OTHER',
};

const PLAYER_CATEGORY_TITLE =
  'Player count: in Only mode, also show games whose player limit equals the number of ' +
  'selected members';

const SortModes = {
  ALPHABETICAL: 'alphabetical',
  NEWEST: 'newest',
};

// Each entry describes what clicking the button DOES, and what the button
// shows NEXT (so after alphabetizing, the button flips to offer "NEW").
const SORT_MODE_CONFIG = {
  [SortModes.ALPHABETICAL]: {
    sortOptions: { fieldName: ListSortFieldNames.NAME },
    label: 'A-Z',
    icon: 'sort alphabet down',
    nextMode: SortModes.NEWEST,
  },
  [SortModes.NEWEST]: {
    sortOptions: { fieldName: ListSortFieldNames.CREATED_AT, order: SortOrders.DESC },
    label: 'NEW',
    icon: 'sort content descending',
    nextMode: SortModes.ALPHABETICAL,
  },
};

const Filters = React.memo(() => {
  const board = useSelector(selectors.selectCurrentBoard);
  const userIds = useSelector(selectors.selectFilterUserIdsForCurrentBoard);
  const labelIds = useSelector(selectors.selectFilterLabelIdsForCurrentBoard);
  const currentUserId = useSelector(selectors.selectCurrentUserId);
  const kanbanListIds = useSelector(selectors.selectKanbanListIdsForCurrentBoard);

  const withCurrentUserSelector = useSelector(
    (state) => !!selectors.selectCurrentUserMembershipForCurrentBoard(state),
  );

  const dispatch = useDispatch();
  const [t] = useTranslation();
  const [search, setSearch] = useState(board.search);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [sortMode, setSortMode] = useState(SortModes.ALPHABETICAL);

  const debouncedSearch = useMemo(
    () =>
      debounce((nextSearch) => {
        dispatch(entryActions.searchInCurrentBoard(nextSearch));
      }, 400),
    [dispatch],
  );

  const [searchFieldRef, handleSearchFieldRef] = useNestedRef('inputRef');

  const cancelSearch = useCallback(() => {
    debouncedSearch.cancel();
    setSearch('');
    dispatch(entryActions.searchInCurrentBoard(''));
    searchFieldRef.current.blur();
  }, [dispatch, debouncedSearch, searchFieldRef]);

  const handleUserSelect = useCallback(
    (userId) => {
      dispatch(entryActions.addUserToFilterInCurrentBoard(userId));
    },
    [dispatch],
  );

  const handleCurrentUserSelect = useCallback(() => {
    dispatch(entryActions.addUserToFilterInCurrentBoard(currentUserId));
  }, [currentUserId, dispatch]);

  const handleUserDeselect = useCallback(
    (userId) => {
      dispatch(entryActions.removeUserFromFilterInCurrentBoard(userId));
    },
    [dispatch],
  );

  const handleUserClick = useCallback(
    ({
      currentTarget: {
        dataset: { id: userId },
      },
    }) => {
      dispatch(entryActions.removeUserFromFilterInCurrentBoard(userId));
    },
    [dispatch],
  );

  const handleLabelSelect = useCallback(
    (labelId) => {
      dispatch(entryActions.addLabelToFilterInCurrentBoard(labelId));
    },
    [dispatch],
  );

  const handleLabelDeselect = useCallback(
    (labelId) => {
      dispatch(entryActions.removeLabelFromFilterInCurrentBoard(labelId));
    },
    [dispatch],
  );

  const handleLabelClick = useCallback(
    ({
      currentTarget: {
        dataset: { id: labelId },
      },
    }) => {
      dispatch(entryActions.removeLabelFromFilterInCurrentBoard(labelId));
    },
    [dispatch],
  );

  const handleFilterModeClick = useCallback(() => {
    const currentIndex = FILTER_MODE_ORDER.indexOf(board.filterMode);
    const nextMode = FILTER_MODE_ORDER[(currentIndex + 1) % FILTER_MODE_ORDER.length];

    dispatch(entryActions.updateFilterModeInCurrentBoard(nextMode));
  }, [board.filterMode, dispatch]);

  const handlePlayerCategoryClick = useCallback(() => {
    const currentIndex = PLAYER_CATEGORY_ORDER.indexOf(board.playerCategory);
    const nextCategory = PLAYER_CATEGORY_ORDER[(currentIndex + 1) % PLAYER_CATEGORY_ORDER.length];

    dispatch(entryActions.updatePlayerCategoryInCurrentBoard(nextCategory));
  }, [board.playerCategory, dispatch]);

  const handleSortAllListsClick = useCallback(() => {
    const { sortOptions, nextMode } = SORT_MODE_CONFIG[sortMode];

    kanbanListIds.forEach((listId) => {
      dispatch(entryActions.sortList(listId, sortOptions));
    });

    setSortMode(nextMode);
  }, [kanbanListIds, sortMode, dispatch]);

  const handleSearchChange = useCallback(
    (_, { value }) => {
      setSearch(value);
      debouncedSearch(value);
    },
    [debouncedSearch],
  );

  const handleSearchFocus = useCallback(() => {
    setIsSearchFocused(true);
  }, []);

  const handleSearchKeyDown = useCallback(
    (event) => {
      if (event.key === 'Escape') {
        cancelSearch();
      }
    },
    [cancelSearch],
  );

  const handleSearchBlur = useCallback(() => {
    setIsSearchFocused(false);
  }, []);

  const handleCancelSearchClick = useCallback(() => {
    cancelSearch();
  }, [cancelSearch]);

  useDidUpdate(() => {
    setSearch(board.search);
  }, [board.search]);

  const BoardMembershipsPopup = usePopup(BoardMembershipsStep);
  const LabelsPopup = usePopup(LabelsStep);

  const isSearchActive = search || isSearchFocused;

  return (
    <>
      <span className={styles.filter}>
        <BoardMembershipsPopup
          currentUserIds={userIds}
          title="common.filterByMembers"
          onUserSelect={handleUserSelect}
          onUserDeselect={handleUserDeselect}
        >
          <button type="button" className={styles.filterButton}>
            <span className={styles.filterTitle}>{`${t('common.members')}:`}</span>
            {userIds.length === 0 && <span className={styles.filterLabel}>{t('common.all')}</span>}
          </button>
        </BoardMembershipsPopup>
        {userIds.length === 0 && withCurrentUserSelector && (
          <button type="button" className={styles.filterButton} onClick={handleCurrentUserSelect}>
            <span className={styles.filterLabel}>
              <Icon fitted name="target" className={styles.filterLabelIcon} />
            </span>
          </button>
        )}
        {userIds.map((userId) => (
          <span key={userId} className={styles.filterItem}>
            <UserAvatar id={userId} size="tiny" onClick={handleUserClick} />
          </span>
        ))}
      </span>
      <span className={styles.filter}>
        <LabelsPopup
          currentIds={labelIds}
          title="common.filterByLabels"
          onSelect={handleLabelSelect}
          onDeselect={handleLabelDeselect}
        >
          <button type="button" className={styles.filterButton}>
            <span className={styles.filterTitle}>{`${t('common.labels')}:`}</span>
            {labelIds.length === 0 && <span className={styles.filterLabel}>{t('common.all')}</span>}
          </button>
        </LabelsPopup>
        {labelIds.map((labelId) => (
          <span key={labelId} className={styles.filterItem}>
            <LabelChip id={labelId} size="small" onClick={handleLabelClick} />
          </span>
        ))}
      </span>
      <span className={styles.filter}>
        <button
          type="button"
          className={styles.filterButton}
          title={t('common.filterMode', {
            defaultValue: 'Filter mode',
          })}
          onClick={handleFilterModeClick}
        >
          <Icon fitted name={FILTER_MODE_ICON[board.filterMode]} className={styles.filterLabelIcon} />
          <span className={styles.filterTitle}>
            {t(`common.filterMode${board.filterMode}`, {
              defaultValue: board.filterMode.toUpperCase(),
            })}
          </span>
        </button>
      </span>
      <span className={styles.filter}>
        <button
          type="button"
          className={styles.filterButton}
          title={PLAYER_CATEGORY_TITLE}
          onClick={handlePlayerCategoryClick}
        >
          <Icon fitted name="users" className={styles.filterLabelIcon} />
          <span className={styles.filterTitle}>
            {PLAYER_CATEGORY_LABEL[board.playerCategory || PlayerCategoryModes.OFF]}
          </span>
        </button>
      </span>
      <span className={styles.filter}>
        <button
          type="button"
          className={styles.filterButton}
          title={t('common.sortAllLists', {
            defaultValue: 'Sort all lists',
          })}
          onClick={handleSortAllListsClick}
        >
          <Icon fitted name={SORT_MODE_CONFIG[sortMode].icon} className={styles.filterLabelIcon} />
          <span className={styles.filterTitle}>{SORT_MODE_CONFIG[sortMode].label}</span>
        </button>
      </span>
      <span className={styles.filter}>
        <Input
          ref={handleSearchFieldRef}
          value={search}
          placeholder={t('common.searchCards')}
          maxLength={128}
          icon={
            isSearchActive ? (
              <Icon link name="cancel" onClick={handleCancelSearchClick} />
            ) : (
              'search'
            )
          }
          className={classNames(styles.search, !isSearchActive && styles.searchInactive)}
          onFocus={handleSearchFocus}
          onKeyDown={handleSearchKeyDown}
          onChange={handleSearchChange}
          onBlur={handleSearchBlur}
        />
      </span>
    </>
  );
});

export default Filters;
