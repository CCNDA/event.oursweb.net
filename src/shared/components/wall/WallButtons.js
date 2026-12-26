import React, { Component, PropTypes } from 'react'
import { a11yText } from 'shared/utils/a11y-text'
import { Link } from 'react-router'

export default class WallButtons extends Component {

  static propTypes = {}

  static contextTypes = {
    translator: PropTypes.object
  }

  constructor (props) {
    super(props)
  }

  render () {
    const Translate = require('react-translate-component')
    return (
      <div className="switch-btns">
        <div className="ui buttons">
          <Link className="ui red small icon button" to="/nearby" aria-label={a11yText(this.context, 'header.nearby')}>
            <i className="location arrow icon" aria-hidden="true"></i>
          </Link>
          <Link activeClassName="active" className="ui red small button" to="/w/today">
            <Translate content="header.overview" />
          </Link>
          <Link activeClassName="active" className="ui red small button" to="/w/cal">
            <Translate content="header.cal" />
          </Link>
          <Link activeClassName="active" className="ui red small button" to="/w/cprop">
            <Translate content="header.cprop" />
          </Link>
        </div>
      </div>
    )
  }
}
