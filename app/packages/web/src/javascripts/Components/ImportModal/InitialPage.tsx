import { ImportModalController } from '@/Components/ImportModal/ImportModalController'
import { observer } from 'mobx-react-lite'
import Button from '../Button/Button'
import Icon from '../Icon/Icon'
import { c } from 'ttag'

type Props = {
  setFiles: ImportModalController['setFiles']
  selectFiles: (service?: string) => Promise<void>
}

const ImportModalInitialPage = ({ setFiles, selectFiles }: Props) => {
  return (
    <>
      <button
        onClick={() => selectFiles()}
        className="flex min-h-[30vh] w-full flex-col items-center justify-center gap-2 rounded border-2 border-dashed border-info p-2 hover:border-4"
        onDragStart={(e) => e.preventDefault()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const files = Array.from(e.dataTransfer.files)
          setFiles(files)
        }}
      >
        <div className="text-lg font-semibold">{c('B1.Account.ImportExport.Info')
          .t`Drag and drop an export to auto-detect and import`}</div>
        <div className="text-sm">{c('B1.Account.ImportExport.Info').t`Or click to choose an export`}</div>
      </button>
      <div className="my-4 w-full text-center">{c('B1.Account.ImportExport.Info').t`or import from:`}</div>
      <div className="flex flex-wrap items-center justify-center gap-4">
        <Button className="flex items-center !py-2" onClick={() => selectFiles('evernote')}>
          <Icon type="evernote" className="mr-2 text-[#14cc45]" />
          Evernote
        </Button>
        <Button className="flex items-center !py-2" onClick={() => selectFiles('google-keep')}>
          <Icon type="gkeep" className="mr-2 text-[#fbbd00]" />
          Google Keep
        </Button>
        <Button className="flex items-center !py-2" onClick={() => selectFiles('simplenote')}>
          <Icon type="simplenote" className="mr-2 text-[#3360cc]" />
          Simplenote
        </Button>
        <Button className="flex items-center !py-2" onClick={() => selectFiles('aegis')}>
          <Icon type="aegis" className="mr-2 rounded bg-[#0d47a1] p-1 text-[#fff]" size="normal" />
          Aegis
        </Button>
        <Button className="flex items-center !py-2" onClick={() => selectFiles('plaintext')}>
          <Icon type="plain-text" className="mr-2 text-info" />
          {c('B1.Account.ImportExport.ImportSource').t`Plain text`}
        </Button>
        <Button className="flex items-center !py-2" onClick={() => selectFiles('html')}>
          <Icon type="rich-text" className="mr-2 text-accessory-tint-2" />
          HTML
        </Button>
      </div>
    </>
  )
}

export default observer(ImportModalInitialPage)
