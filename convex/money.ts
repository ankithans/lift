import * as c from './core/money';
import * as s from './core/statements';
import { userAction, userMutation, userQuery } from './lib/commands';

export const overview = userQuery(c.getMoneyOverview);
export const list = userQuery(c.listTransactions);
export const get = userQuery(c.getTransaction);
export const categories = userQuery(c.listMoneyCategories);
export const accounts = userQuery(c.listMoneyAccounts);
export const statements = userQuery(s.listStatements);
export const statement = userQuery(s.getStatement);
export const add = userMutation(c.addTransaction);
export const update = userMutation(c.updateTransaction);
export const remove = userMutation(c.deleteTransaction);
export const setLine = userMutation(s.setStatementLine);
export const confirm = userMutation(s.confirmStatement);
export const discard = userMutation(s.discardStatement);
export const keepOriginal = userMutation(s.keepStatementOriginal);
export const importStatement = userAction(s.importStatement);
