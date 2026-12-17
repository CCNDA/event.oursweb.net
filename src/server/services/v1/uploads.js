import Resource from 'koa-resource-router'
import RestAuth from 'src/server/passport/auth/rest-auth'
import multer from 'koa-multer'
import { includes } from 'lodash'
import { UPLOAD_ROOT, changeDest, dayOf, onFileSizeLimit } from 'src/server/services/v1/upload-dest'
import { config as r2Config, putFile as r2Put } from 'src/server/r2'

const mimeTypes = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'application/pdf',
  'application/vnd.ms-word',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
]

// 副檔名也要對得上類型：本機 /uploads/* 回應類型是照副檔名給的，只看瀏覽器自報的 mimetype 不夠
const extTypes = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  gif: ['image/gif'],
  pdf: ['application/pdf'],
  doc: ['application/msword', 'application/vnd.ms-word'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document']
}

function allowedFile (extension, mimetype) {
  const ext = String(extension || '').toLowerCase()
  return Object.prototype.hasOwnProperty.call(extTypes, ext) && includes(extTypes[ext], mimetype)
}


const MulterMiddleware = multer({
  putSingleFilesInArray: true,
  dest: UPLOAD_ROOT,
  changeDest: (dest, req, res) => changeDest(dest, req, res),
  rename: function (fieldname, filename) {
    return filename + '_' + Date.now()
  },
  limits: {
    fileSize: 1024 * 1024 * 5,
    files: 1
  },
  onFileSizeLimit,
  onFileUploadStart: (file, req, res) => {
    return includes(mimeTypes, file.mimetype) && allowedFile(file.extension, file.mimetype)
  }
})

export default new Resource('uploads', {
  // POST /uploads
  create: [ RestAuth, MulterMiddleware, function *(next) {
    if (Object.keys(this.req.files).length > 0) {
      const filename = Object.keys(this.req.files)[0]
      const fileinfo = this.req.files[filename][0]
      if (!fileinfo.failed) {
        const day = dayOf(fileinfo.path)
        // 同時傳一份到 R2；失敗只記 log，本機檔還在，網站照常能讀
        if (r2Config().canWrite) {
          try {
            yield r2Put(fileinfo.path, day + '/' + fileinfo.name, fileinfo.mimetype)
          } catch (err) {
            console.error('[uploads] R2 上傳失敗', day + '/' + fileinfo.name, err.message)
          }
        }
        this.body = {
          response: {
            name: day + '/' + fileinfo.name,
            ext: fileinfo.extension
          }
        }
        return
      }
    }

    this.body = { errors: 'upload error' }
  }]
})
