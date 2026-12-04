using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Inklayer.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class ProductSpaces : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Docs_OrganizationId_PathKey",
                table: "Docs");

            migrationBuilder.DropIndex(
                name: "IX_DocFolders_OrganizationId_PathKey",
                table: "DocFolders");

            migrationBuilder.AddColumn<Guid>(
                name: "ProjectId",
                table: "Docs",
                type: "TEXT",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ProjectId",
                table: "DocFolders",
                type: "TEXT",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Docs_General_PathKey",
                table: "Docs",
                columns: new[] { "OrganizationId", "PathKey" },
                unique: true,
                filter: "\"DeletedAt\" IS NULL AND \"ProjectId\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_Docs_Project_PathKey",
                table: "Docs",
                columns: new[] { "ProjectId", "PathKey" },
                unique: true,
                filter: "\"DeletedAt\" IS NULL AND \"ProjectId\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_DocFolders_General_PathKey",
                table: "DocFolders",
                columns: new[] { "OrganizationId", "PathKey" },
                unique: true,
                filter: "\"ProjectId\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_DocFolders_Project_PathKey",
                table: "DocFolders",
                columns: new[] { "ProjectId", "PathKey" },
                unique: true,
                filter: "\"ProjectId\" IS NOT NULL");

            migrationBuilder.AddForeignKey(
                name: "FK_DocFolders_Projects_ProjectId",
                table: "DocFolders",
                column: "ProjectId",
                principalTable: "Projects",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);

            migrationBuilder.AddForeignKey(
                name: "FK_Docs_Projects_ProjectId",
                table: "Docs",
                column: "ProjectId",
                principalTable: "Projects",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_DocFolders_Projects_ProjectId",
                table: "DocFolders");

            migrationBuilder.DropForeignKey(
                name: "FK_Docs_Projects_ProjectId",
                table: "Docs");

            migrationBuilder.DropIndex(
                name: "IX_Docs_General_PathKey",
                table: "Docs");

            migrationBuilder.DropIndex(
                name: "IX_Docs_Project_PathKey",
                table: "Docs");

            migrationBuilder.DropIndex(
                name: "IX_DocFolders_General_PathKey",
                table: "DocFolders");

            migrationBuilder.DropIndex(
                name: "IX_DocFolders_Project_PathKey",
                table: "DocFolders");

            migrationBuilder.DropColumn(
                name: "ProjectId",
                table: "Docs");

            migrationBuilder.DropColumn(
                name: "ProjectId",
                table: "DocFolders");

            migrationBuilder.CreateIndex(
                name: "IX_Docs_OrganizationId_PathKey",
                table: "Docs",
                columns: new[] { "OrganizationId", "PathKey" },
                unique: true,
                filter: "\"DeletedAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_DocFolders_OrganizationId_PathKey",
                table: "DocFolders",
                columns: new[] { "OrganizationId", "PathKey" },
                unique: true);
        }
    }
}
