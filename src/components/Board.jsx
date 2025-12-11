// src/components/Board.jsx
import React from "react";
import { Chessboard } from "react-chessboard";

const Board = ({ game, onPieceDrop }) => {
  return (
    <div className="board-wrapper">
      <Chessboard 
        position={game.fen()} 
        onPieceDrop={onPieceDrop}
        boardWidth={500}
        customBoardStyle={{
          borderRadius: "4px",
          boxShadow: "0 5px 15px rgba(0, 0, 0, 0.5)"
        }}
      />
    </div>
  );
};

export default Board;