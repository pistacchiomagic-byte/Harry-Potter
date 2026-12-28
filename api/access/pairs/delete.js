import { handleApi } from "../../../lib/core.js";

export default function handler(req, res) {
  return handleApi(req, res, "/api/access/pairs/delete");
}
