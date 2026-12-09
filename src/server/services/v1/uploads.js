import Resource from 'koa-resource-router'
import RestAuth from 'src/server/passport/auth/rest-auth'
import multer from 'koa-multer'
import fs from 'fs'
import { includes } from 'lodash'
import moment from 'moment'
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

const today = moment().format('YYYYMMDD')

const MulterMiddleware = multer({
  putSingleFilesInArray: true,
  dest: './uploads/' + today + '/',
  rename: function (fieldname, filename) {
    return filename + '_' + Date.now()
  },
  limits: {
    fileSize: 1024 * 1024 * 5,
    files: 1
  },
  onFileSizeLimit: (file) => {
    file.failed = true
    fs.unlink('./' + today + '/' + file.path)
  },
  onFileUploadStart: (file, req, res) => {
    return includes(mimeTypes, file.mimetype)
  }
})

export default new Resource('uploads', {
  // POST /uploads
  create: [ RestAuth, MulterMiddleware, function *(next) {
    if (Object.keys(this.req.files).length > 0) {
      const filename = Object.keys(this.req.files)[0]
      const fileinfo = this.req.files[filename][0]
      if (!fileinfo.failed) {
        // 同時傳一份到 R2；失敗只記 log，本機檔還在，網站照常能讀
        if (r2Config().canWrite) {
          try {
            yield r2Put(fileinfo.path, today + '/' + fileinfo.name, fileinfo.mimetype)
          } catch (err) {
            console.error('[uploads] R2 上傳失敗', today + '/' + fileinfo.name, err.message)
          }
        }
        this.body = {
          response: {
            name: today + '/' + fileinfo.name,
            ext: fileinfo.extension
          }
        }
        return
      }
    }

    this.body = { errors: 'upload error' }
  }]
})
