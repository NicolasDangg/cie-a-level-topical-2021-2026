// Vercel Function behind /owner (see vercel.json rewrites). The code lives in
// server/, which is never part of the public site.
import { handleOwner } from '../server/owner/handler.mjs'
import { markingRoutes } from '../server/marking/routes.mjs'

export default {
  fetch(request) {
    return handleOwner(request, { api: markingRoutes })
  },
}
