import * as path from 'path'

import { Env } from '../src/Bootstrap/Env'
import { HomeServer } from '../src/Server/HomeServer'

const homeServer = new HomeServer()

// Compiled code runs from dist/bin/, sources from bin/. Resolve the package
// root in both layouts so data/ never lands inside the dist/ build output.
const packageRoot = path.basename(path.dirname(__dirname)) === 'dist' ? path.join(__dirname, '..', '..') : path.join(__dirname, '..')

const env: Env = new Env()
env.load()

try {
  Promise.resolve(
    homeServer.start({
      dataDirectoryPath: path.join(packageRoot, 'data'),
      logStreamCallback: (chunk: Buffer) => {
        // eslint-disable-next-line no-console
        console.log(chunk.toString())
      },
      environment: env.getAll(),
    }),
  ).catch((error) => {
     
    console.error(`Could not start server: ${error.message}`)
  })
} catch (error) {
   
  console.error((error as Error).stack)
}
