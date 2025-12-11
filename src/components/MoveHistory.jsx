// src/components/MoveHistory.jsx
import React from "react";

const MoveHistory = ({ history }) => {
  return (
    <div className="history-container">
      <h3>Move History</h3>
      <div className="history-list">
        {history.map((move, index) => (
          <span key={index} className="move-item">
            {index + 1}. {move}
          </span>
        ))}
      </div>
    </div>
  );
};
