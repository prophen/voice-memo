import "server-only";
import { getHarakumo } from "./harakumo";
import { resourceId } from "~/lib/config";
import { createQuery } from "~/lib/sql";
export const query = createQuery((sql, params) =>
  getHarakumo().databases.query(
    resourceId("HARAKUMO_DATABASE_ID"),
    sql,
    params,
  ),
);
