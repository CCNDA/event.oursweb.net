import { isArray } from 'lodash';

module.exports = (sequelize, Sequelize) => {
  const Location = sequelize.define('locations', {
    id: {
      allowNull: false,
      autoIncrement: true,
      primaryKey: true,
      type: Sequelize.BIGINT
    },
    postId: {
      allowNull: false,
      type: Sequelize.BIGINT,
      field: 'post_id'
    },
    geometry: {
      type: Sequelize.GEOMETRY('POINT'),
      get() {
        const geoPoint = this.getDataValue('geometry');
        return geoPoint === null ? null : geoPoint.coordinates;
      },
      set(coords) {
        if (coords === null) {
          this.setDataValue('geometry', null);
        } else {
          this.setDataValue('geometry', { type: 'Point', coordinates: coords });
        }
      },
      validate: {
        // set() 已把 [lng, lat] 包成 GeoJSON Point，驗證拿到的是包好的物件（2025-06 改成 validate 後一直判失敗、
        // locations 從 2025-06-22 起就沒再寫入：Asana 1221771790161214）
        isCoordinateArray(value) {
          if (value === null) return;
          const coords = (value && !isArray(value) && value.type === 'Point') ? value.coordinates : value;
          if (!isArray(coords) || coords.length !== 2 || !coords.every((n) => typeof n === 'number' && isFinite(n))) {
            throw new Error('Must be an array with a coordinate');
          }
        }
      }
    }
  });

  Location.associate = (models) => {
    Location.belongsTo(models.posts, {
      foreignKey: 'postId'
    });
  };

  Location.prototype.toJSON = function () {
    const values = Object.assign({}, this.get());
    delete values.updated_at;
    delete values.deleted_at;
    return values;
  };

  return Location;
};
