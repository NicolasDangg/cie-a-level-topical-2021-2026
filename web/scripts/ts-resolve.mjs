// Lets `node --test` load the owner app's TypeScript modules directly (Node
// strips types itself); this only adds the ".ts"/".tsx" the imports leave out.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (err) {
      if (!specifier.startsWith('.') || /\.[cm]?[jt]sx?$/.test(specifier)) throw err
      for (const ext of ['.ts', '.tsx']) {
        try {
          return next(specifier + ext, context)
        } catch {
          // try the next extension
        }
      }
      throw err
    }
  },
})
