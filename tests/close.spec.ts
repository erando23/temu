import {test} from './fixtures/accounts'
import {checkClose} from './fixtures/close'

test.use({suite:'close',viewport:{width:320,height:740}})
checkClose('layar')
