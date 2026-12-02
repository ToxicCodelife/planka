exports.up = async (knex) => {
  // "have" is now called "owned"; "played" is a new status between owned and done.
  await knex('card_membership').where({ status: 'have' }).update({ status: 'owned' });
};

exports.down = async (knex) => {
  await knex('card_membership').where({ status: 'owned' }).update({ status: 'have' });
  // "played" has no equivalent in the old scheme -- closest is "have".
  await knex('card_membership').where({ status: 'played' }).update({ status: 'have' });
};
